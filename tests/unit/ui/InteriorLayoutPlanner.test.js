import { openInteriorLayoutPlanner } from '../../../src/ui/campaigns/InteriorLayoutPlanner.js';
import { interiorStairLayout } from '../../../src/campaigns/InteriorStairGeometry.js';

const floors = [
  { id: 'floor-1', elevationFeet: 0 },
  { id: 'floor-2', elevationFeet: 10 },
];

function open(options = {}) {
  const result = openInteriorLayoutPlanner({
    gridSize: { cols: 10, rows: 10 },
    floors,
    ...options,
  });
  const dialog = document.querySelector('[aria-label="Interior layout planner"]');
  const grid = dialog.querySelector('[aria-label="Interior planning grid"]');
  grid.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 500 });
  return { result, dialog, grid };
}

function pointer(target, type, x, y, button = 0, shiftKey = false) {
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button,
      shiftKey,
    })
  );
}

function drag(grid, target, from, to) {
  pointer(target, 'pointerdown', ...from);
  pointer(window, 'pointermove', ...to);
  pointer(window, 'pointerup', ...to);
}

afterEach(() => {
  document.querySelector('[aria-label="Cancel interior plan"]')?.click();
  document.body.replaceChildren();
});

test('shows the immediately lower floor as a ghost when switching or adding floors', () => {
  const initialPlan = {
    version: 1,
    floors: [...floors, { id: 'floor-3', elevationFeet: 20 }],
    areas: ['floor-1', 'floor-2', 'floor-3'].map((floorId, index) => ({
      id: `area-${index + 1}`,
      floorId,
      xFeet: index * 10,
      zFeet: 0,
      widthFeet: 5,
      depthFeet: 5,
    })),
    connections: [],
  };
  const { dialog, grid } = open({ initialPlan });
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-3';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  expect(grid.querySelector('[data-ghost-area="area-2"]')).not.toBeNull();
  expect(grid.querySelector('[data-ghost-area="area-1"]')).toBeNull();
  floor.value = 'floor-1';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  expect(grid.querySelectorAll('[data-ghost-area]')).toHaveLength(0);
  dialog.querySelector('[aria-label="Add interior floor"]').click();
  expect(floor.value).toBe('floor-4');
  expect(grid.querySelector('[data-ghost-area="area-3"]')).not.toBeNull();
});

test('puts floor selection and floor controls in the planner sidebar', () => {
  const { dialog } = open();
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  const sidebar = dialog.querySelector('aside');
  expect(floor.size).toBeGreaterThan(1);
  expect(sidebar.contains(floor)).toBe(true);
  expect(sidebar.contains(dialog.querySelector('[aria-label="Add interior floor"]'))).toBe(true);
  expect(sidebar.contains(dialog.querySelector('[aria-label="Remove interior floor"]'))).toBe(true);
  expect(sidebar.contains(dialog.querySelector('[aria-label="Interior connections"]'))).toBe(true);
});

test('selecting a named connection highlights its endpoints on the planning grid', () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [
      {
        id: 'a',
        name: 'Entry',
        floorId: 'floor-1',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 10,
        depthFeet: 10,
      },
      {
        id: 'b',
        name: 'Vault',
        floorId: 'floor-1',
        xFeet: 20,
        zFeet: 0,
        widthFeet: 10,
        depthFeet: 10,
      },
    ],
    connections: [0, 5].map((offsetFeet, index) => ({
      id: `door-${index + 1}`,
      kind: 'door',
      ends: [
        { areaId: 'a', side: 'east', offsetFeet },
        { areaId: 'b', side: 'west', offsetFeet },
      ],
    })),
  };
  const { dialog, grid } = open({ initialPlan });
  const selector = dialog.querySelector('[aria-label="Interior connections"]');
  expect(selector.options[0].textContent).toMatch(/entry.*vault/i);
  selector.value = 'door-2';
  selector.dispatchEvent(new Event('change', { bubbles: true }));
  expect(
    grid.querySelector('[data-connection-id="door-2"]').classList.contains('is-selected')
  ).toBe(true);
  expect(
    grid.querySelector('[data-connection-id="door-1"]').classList.contains('is-selected')
  ).toBe(false);
});

test('zooms, pans and fits the planning grid without changing rooms', async () => {
  const { result, dialog, grid } = open();
  const view = () => grid.getAttribute('viewBox').split(' ').map(Number);
  expect(view()).toEqual([0, 0, 10, 10]);
  dialog.querySelector('[aria-label="Zoom in on interior plan"]').click();
  const zoomed = view();
  expect(zoomed[2]).toBeLessThan(10);
  pointer(grid, 'pointerdown', 250, 250, 0, true);
  pointer(window, 'pointermove', 350, 250, 0, true);
  pointer(window, 'pointerup', 350, 250, 0, true);
  expect(view()[0]).toBeLessThan(zoomed[0]);
  expect(grid.querySelectorAll('[data-area-id]')).toHaveLength(0);
  dialog.querySelector('[aria-label="Fit interior plan"]').click();
  expect(view()).toEqual([0, 0, 10, 10]);
  dialog.querySelector('[aria-label="Cancel interior plan"]').click();
  await expect(result).resolves.toBeNull();
});

test('edits floor sizes independently and refuses to clip existing rooms', async () => {
  const initialPlan = {
    version: 1,
    floors: [
      { id: 'floor-1', elevationFeet: 0, gridSize: { cols: 10, rows: 10 } },
      { id: 'floor-2', elevationFeet: 10, gridSize: { cols: 10, rows: 6 } },
    ],
    areas: [
      { id: 'a', floorId: 'floor-1', xFeet: 35, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'floor-2', xFeet: 35, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'ladder',
        kind: 'ladder',
        ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
      },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan });
  const size = dialog.querySelector('[aria-label="Edit floor size"]');
  const width = dialog.querySelector('[aria-label="Floor width in squares"]');
  const height = dialog.querySelector('[aria-label="Floor height in squares"]');
  const apply = dialog.querySelector('[aria-label="Apply floor size"]');
  size.click();
  width.value = '8';
  apply.click();
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/fit.*floor/i);
  expect(grid.getAttribute('viewBox')).toBe('0 0 10 10');
  width.value = '12';
  apply.click();
  expect(grid.getAttribute('viewBox')).toBe('0 0 12 10');
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-2';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  expect(size.textContent).toMatch(/10.*6/);
  expect(grid.getAttribute('viewBox')).toBe('0 0 12 10');
  size.click();
  width.value = '11';
  height.value = '8';
  apply.click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    floors: [
      { id: 'floor-1', gridSize: { cols: 12, rows: 10 } },
      { id: 'floor-2', gridSize: { cols: 11, rows: 8 } },
    ],
  });
  expect(initialPlan.floors[0].gridSize).toEqual({ cols: 10, rows: 10 });
});

test('the planner defaults to the chosen biome and allows floor and room overrides', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [
      { id: 'a', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'floor-1', xFeet: 20, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'a', side: 'east', offsetFeet: 0 },
          { areaId: 'b', side: 'west', offsetFeet: 0 },
        ],
      },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan, defaultBiome: 'dungeon' });
  drag(grid, grid.querySelector('[data-area-id="b"]'), [250, 75], [250, 75]);
  dialog.querySelector('[aria-label="Edit interior biomes"]').click();
  const floorBiome = dialog.querySelector('[aria-label="Floor biome"]');
  const areaBiome = dialog.querySelector('[aria-label="Selected room biome"]');
  expect(floorBiome.value).toBe('dungeon');
  expect(areaBiome.value).toBe('');
  floorBiome.value = 'cavern';
  areaBiome.value = 'dungeon';
  dialog.querySelector('[aria-label="Apply interior biomes"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.floors[0].biomeKey).toBe('cavern');
  expect(plan.areas[0].biomeKey).toBeUndefined();
  expect(plan.areas[1].biomeKey).toBe('dungeon');
  expect(initialPlan.floors[0].biomeKey).toBeUndefined();
});

test('a hidden cavern biome is not offered when choosing interior biomes', () => {
  const { dialog } = open({ defaultBiome: 'dungeon' });
  for (const label of ['Floor biome', 'Selected room biome'])
    expect(dialog.querySelector(`[aria-label="${label}"] option[value="eldritchRift"]`)).toBeNull();
});

test('existing hidden cavern biomes remain visible but cannot be selected for new rooms', async () => {
  const initialPlan = {
    version: 1,
    floors: [{ ...floors[0], biomeKey: 'eldritchRift' }],
    areas: [
      {
        id: 'a',
        floorId: 'floor-1',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 10,
        depthFeet: 10,
        biomeKey: 'eldritchRift',
      },
    ],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'a', side: 'west', offsetFeet: 0 }] },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan, defaultBiome: 'dungeon' });
  drag(grid, grid.querySelector('[data-area-id="a"]'), [75, 75], [75, 75]);
  dialog.querySelector('[aria-label="Edit interior biomes"]').click();
  for (const label of ['Floor biome', 'Selected room biome']) {
    const select = dialog.querySelector(`[aria-label="${label}"]`);
    expect(select.value).toBe('eldritchRift');
    expect(select.selectedOptions[0].disabled).toBe(true);
  }
  dialog.querySelector('[aria-label="Apply interior biomes"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    floors: [{ biomeKey: 'eldritchRift' }],
    areas: [{ biomeKey: 'eldritchRift' }],
  });
});

test('Hearthfold cavern rooms can switch to newly supported fungal scenery', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [{ id: 'a', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 }],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'a', side: 'west', offsetFeet: 0 }] },
    ],
  };
  const { result, dialog, grid } = open({
    initialPlan,
    defaultBiome: 'cavern',
    assetPack: 'hearthfold',
  });
  drag(grid, grid.querySelector('[data-area-id="a"]'), [75, 75], [75, 75]);
  dialog.querySelector('[aria-label="Edit interior biomes"]').click();
  const area = dialog.querySelector('[aria-label="Selected room biome"]');
  area.value = 'fungalGrove';
  dialog.querySelector('[aria-label="Apply interior biomes"]').click();
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/biome choices updated/i);
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(false);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({ areas: [{ id: 'a', biomeKey: 'fungalGrove' }] });
});

test('a customized room can return to its floor biome', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [
      {
        id: 'a',
        floorId: 'floor-1',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 10,
        depthFeet: 10,
        biomeKey: 'cavern',
      },
    ],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'a', side: 'west', offsetFeet: 0 }] },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan, defaultBiome: 'dungeon' });
  drag(grid, grid.querySelector('[data-area-id="a"]'), [75, 75], [75, 75]);
  dialog.querySelector('[aria-label="Edit interior biomes"]').click();
  dialog.querySelector('[aria-label="Selected room biome"]').value = '';
  dialog.querySelector('[aria-label="Apply interior biomes"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({ areas: [{ id: 'a', biomeKey: null }] });
});

test('shows a larger lower-floor ghost without allowing edits outside the current floor', () => {
  const initialPlan = {
    version: 1,
    floors: [
      { id: 'floor-1', elevationFeet: 0, gridSize: { cols: 20, rows: 10 } },
      { id: 'floor-2', elevationFeet: 10, gridSize: { cols: 10, rows: 10 } },
    ],
    areas: [
      { id: 'lower', floorId: 'floor-1', xFeet: 70, zFeet: 0, widthFeet: 20, depthFeet: 10 },
      { id: 'upper', floorId: 'floor-2', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [],
  };
  const { dialog, grid } = open({ initialPlan });
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-2';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  expect(grid.getAttribute('viewBox')).toBe('0 0 20 10');
  expect(grid.querySelector('[data-ghost-area="lower"]')).not.toBeNull();
  pointer(grid, 'pointerdown', 375, 25);
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/inside the current floor/i);
  expect(grid.querySelectorAll('[data-area-id]')).toHaveLength(1);
});

test('one upper-floor point connects to the nearest room below and warns about skipped floors', async () => {
  const initialPlan = {
    version: 1,
    floors: [...floors, { id: 'floor-3', elevationFeet: 20 }],
    areas: [
      { id: 'lower', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      { id: 'middle', floorId: 'floor-2', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 5 },
      { id: 'upper', floorId: 'floor-3', xFeet: 5, zFeet: 5, widthFeet: 15, depthFeet: 15 },
    ],
    connections: [
      {
        id: 'existing',
        kind: 'ladder',
        ends: ['lower', 'middle'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
      },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan });
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-3';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Vertical connection type"]').value = 'rope';
  dialog.querySelector('[aria-label="Connect floors"]').click();
  pointer(grid.querySelector('[data-area-id="upper"]'), 'pointerdown', 125, 125);
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/skip.*1.*floor/i);
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(false);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.connections[1]).toMatchObject({
    kind: 'rope',
    ends: [
      { areaId: 'lower', xFeet: 10, zFeet: 10 },
      { areaId: 'upper', xFeet: 5, zFeet: 5 },
    ],
  });
});

test('a vertical connection reports when no lower room contains the selected point', () => {
  const initialPlan = {
    version: 1,
    floors,
    areas: [
      { id: 'lower', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      { id: 'upper', floorId: 'floor-2', xFeet: 15, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [],
  };
  const { dialog, grid } = open({ initialPlan });
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-2';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Vertical connection type"]').value = 'ladder';
  dialog.querySelector('[aria-label="Connect floors"]').click();
  pointer(grid.querySelector('[data-area-id="upper"]'), 'pointerdown', 175, 25);
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/no .*room.*below/i);
  expect(dialog.querySelector('[aria-label="Interior connections"]').options).toHaveLength(0);
});

test.each(
  ['stairs', 'spiral-stairs', 'ramp'].flatMap((kind) =>
    ['north', 'east', 'south', 'west'].map((direction) => [kind, direction])
  )
)('a single-point %s descends in the selected %s direction', async (kind, direction) => {
  const initialPlan = {
    version: 1,
    floors,
    areas: [
      { id: 'lower', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
      { id: 'upper', floorId: 'floor-2', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
    ],
    connections: [],
  };
  const { result, dialog, grid } = open({
    gridSize: { cols: 12, rows: 12 },
    initialPlan,
    checkStairLayouts: true,
  });
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-2';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Vertical connection type"]').value = kind;
  dialog.querySelector('[aria-label="Connect floors"]').click();
  pointer(grid.querySelector('[data-area-id="upper"]'), 'pointerdown', 230, 230);
  const selector = dialog.querySelector('[aria-label="Direction of descent"]');
  selector.value = direction;
  selector.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Apply floor connection"]').click();
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(false);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  const connection = plan.connections[0];
  expect(connection).toMatchObject({
    kind,
    downDirection: direction,
    ends: [
      { areaId: 'lower', xFeet: 25, zFeet: 25 },
      { areaId: 'upper', xFeet: 25, zFeet: 25 },
    ],
  });
  const path = interiorStairLayout(plan, connection).upperPath;
  const from = path.at(-1);
  const toward = path.at(-2);
  const dx = toward.x - from.x;
  const dz = toward.z - from.z;
  const actual =
    Math.abs(dx) >= Math.abs(dz) ? (dx > 0 ? 'east' : 'west') : dz > 0 ? 'south' : 'north';
  expect(actual).toBe(direction);
});

test('a direction that does not fit can be changed without moving the chosen point', async () => {
  const initialPlan = {
    version: 1,
    floors,
    areas: [
      { id: 'lower', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
      { id: 'upper', floorId: 'floor-2', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
    ],
    connections: [],
  };
  const { result, dialog, grid } = open({
    gridSize: { cols: 12, rows: 12 },
    initialPlan,
    checkStairLayouts: true,
  });
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-2';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Vertical connection type"]').value = 'ramp';
  dialog.querySelector('[aria-label="Connect floors"]').click();
  pointer(grid.querySelector('[data-area-id="upper"]'), 'pointerdown', 105, 230);
  const direction = dialog.querySelector('[aria-label="Direction of descent"]');
  const apply = dialog.querySelector('[aria-label="Apply floor connection"]');
  direction.value = 'west';
  direction.dispatchEvent(new Event('change', { bubbles: true }));
  apply.click();
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/enlarge|room/i);
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(true);
  direction.value = 'north';
  direction.dispatchEvent(new Event('change', { bubbles: true }));
  apply.click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    connections: [
      {
        kind: 'ramp',
        downDirection: 'north',
        ends: [
          { areaId: 'lower', xFeet: 10, zFeet: 25 },
          { areaId: 'upper', xFeet: 10, zFeet: 25 },
        ],
      },
    ],
  });
});

test('moving a room keeps a directed stairway aligned at its original grid point', async () => {
  const initialPlan = {
    version: 1,
    floors,
    areas: [
      { id: 'lower', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
      { id: 'upper', floorId: 'floor-2', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
    ],
    connections: [
      {
        id: 'stairs',
        kind: 'stairs',
        downDirection: 'north',
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 25, zFeet: 25 })),
      },
    ],
  };
  const { result, dialog, grid } = open({
    gridSize: { cols: 14, rows: 14 },
    initialPlan,
    checkStairLayouts: true,
  });
  drag(grid, grid.querySelector('[data-area-id="lower"]'), [100, 100], [136, 100]);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.areas[0].xFeet).toBe(5);
  expect(plan.connections[0]).toMatchObject({
    downDirection: 'north',
    ends: [
      { xFeet: 20, zFeet: 25 },
      { xFeet: 25, zFeet: 25 },
    ],
  });
});

test('draws rooms, connects opposite walls and links floors before accepting a plan', async () => {
  const { result, dialog, grid } = open();
  const generate = dialog.querySelector('[aria-label="Use interior plan"]');
  expect(generate.disabled).toBe(true);

  drag(grid, grid, [50, 50], [150, 200]);
  drag(grid, grid, [250, 50], [350, 200]);
  pointer(grid.querySelector('[data-area-id="area-1"]'), 'contextmenu', 150, 75, 2);
  pointer(grid.querySelector('[data-area-id="area-2"]'), 'contextmenu', 250, 75, 2);
  expect(grid.querySelector('[data-connection-id="connection-1"]')).not.toBeNull();

  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-2';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  expect(grid.querySelectorAll('[data-ghost-area]')).toHaveLength(2);
  drag(grid, grid, [50, 50], [150, 150]);
  floor.value = 'floor-1';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  expect(grid.querySelector('[data-ghost-area="area-3"]')).toBeNull();
  floor.value = 'floor-2';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Vertical connection type"]').value = 'ladder';
  dialog.querySelector('[aria-label="Connect floors"]').click();
  pointer(grid.querySelector('[data-area-id="area-3"]'), 'pointerdown', 75, 75);
  expect(grid.querySelector('[data-connection-id="connection-2"]')).not.toBeNull();

  expect(generate.disabled).toBe(false);
  generate.click();
  await expect(result).resolves.toMatchObject({
    areas: [
      { id: 'area-1', xFeet: 5, zFeet: 5, widthFeet: 10, depthFeet: 15 },
      { id: 'area-2', xFeet: 25, zFeet: 5, widthFeet: 10, depthFeet: 15 },
      { id: 'area-3', floorId: 'floor-2' },
    ],
    connections: [{ kind: 'passage' }, { kind: 'ladder' }],
  });
});

test('a vertical connection chooses the nearest lower floor with a room at the selected point', async () => {
  const initialPlan = {
    version: 1,
    floors: [...floors, { id: 'floor-3', elevationFeet: 20 }],
    areas: ['floor-1', 'floor-2', 'floor-3'].map((floorId, index) => ({
      id: `area-${index + 1}`,
      floorId,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 20,
      depthFeet: 20,
    })),
    connections: [
      {
        id: 'existing',
        kind: 'ladder',
        ends: ['area-1', 'area-2'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
      },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan });
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-3';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Vertical connection type"]').value = 'ladder';
  dialog.querySelector('[aria-label="Connect floors"]').click();
  pointer(grid.querySelector('[data-area-id="area-3"]'), 'pointerdown', 75, 75);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.connections[1].ends.map(({ areaId }) => areaId)).toEqual(['area-2', 'area-3']);
});

test.each(['stairs', 'spiral-stairs', 'ramp'])(
  'the planner requires enough space for physical %s',
  async (kind) => {
    const { result, dialog, grid } = open();
    drag(grid, grid, [50, 50], [100, 100]);
    const floor = dialog.querySelector('[aria-label="Interior floor"]');
    floor.value = 'floor-2';
    floor.dispatchEvent(new Event('change', { bubbles: true }));
    drag(grid, grid, [50, 50], [100, 100]);
    const type = dialog.querySelector('[aria-label="Vertical connection type"]');
    const connect = dialog.querySelector('[aria-label="Connect floors"]');
    type.value = kind;
    connect.click();
    pointer(grid.querySelector('[data-area-id="area-2"]'), 'pointerdown', 75, 75);
    const direction = dialog.querySelector('[aria-label="Direction of descent"]');
    direction.value = 'north';
    direction.dispatchEvent(new Event('change', { bubbles: true }));
    dialog.querySelector('[aria-label="Apply floor connection"]').click();
    expect(dialog.querySelector('[role="status"]').textContent).toMatch(/enlarge|room/i);
    expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(true);
    dialog.querySelector('[aria-label="Cancel floor connection"]').click();
    type.value = 'ladder';
    connect.click();
    pointer(grid.querySelector('[data-area-id="area-2"]'), 'pointerdown', 75, 75);
    dialog.querySelector('[aria-label="Use interior plan"]').click();
    await expect(result).resolves.toMatchObject({ connections: [{ kind: 'ladder' }] });
  }
);

test('conflicting shaft openings are rejected in the planner and can be moved', async () => {
  const initialPlan = {
    version: 1,
    floors: [...floors, { id: 'floor-3', elevationFeet: 20 }],
    areas: ['floor-1', 'floor-2', 'floor-3'].map((floorId, index) => ({
      id: `area-${index + 1}`,
      floorId,
      xFeet: 5,
      zFeet: 5,
      widthFeet: 15,
      depthFeet: 15,
    })),
    connections: [
      {
        id: 'first',
        kind: 'trap-door',
        ends: ['area-1', 'area-3'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
      },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan, checkShaftOpenings: true });
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-3';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Vertical connection type"]').value = 'rope';
  const connect = dialog.querySelector('[aria-label="Connect floors"]');
  connect.click();
  pointer(grid.querySelector('[data-area-id="area-3"]'), 'pointerdown', 75, 75);
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/openings cannot overlap/i);
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(true);
  pointer(grid.querySelector('[data-area-id="area-3"]'), 'pointerdown', 125, 75);
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(false);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    connections: [{ id: 'first' }, { kind: 'rope' }],
  });
});

test('moving an aligned room keeps its shaft in the same grid square when it still fits', async () => {
  const initialPlan = {
    version: 1,
    floors,
    areas: [
      { id: 'a', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 15, depthFeet: 15 },
      { id: 'b', floorId: 'floor-2', xFeet: 5, zFeet: 5, widthFeet: 15, depthFeet: 15 },
    ],
    connections: [
      {
        id: 'ladder',
        kind: 'ladder',
        ends: [
          { areaId: 'a', xFeet: 5, zFeet: 5 },
          { areaId: 'b', xFeet: 5, zFeet: 5 },
        ],
      },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan });
  drag(grid, grid.querySelector('[data-area-id="a"]'), [75, 75], [125, 75]);
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(false);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    areas: [
      { id: 'a', xFeet: 10 },
      { id: 'b', xFeet: 5 },
    ],
    connections: [
      {
        ends: [
          { areaId: 'a', xFeet: 0 },
          { areaId: 'b', xFeet: 5 },
        ],
      },
    ],
  });
});

test('moving a room cannot leave an aligned shaft outside its boundaries', async () => {
  const initialPlan = {
    version: 1,
    floors,
    areas: [
      { id: 'a', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 5, depthFeet: 5 },
      { id: 'b', floorId: 'floor-2', xFeet: 5, zFeet: 5, widthFeet: 5, depthFeet: 5 },
    ],
    connections: [
      {
        id: 'ladder',
        kind: 'ladder',
        ends: [
          { areaId: 'a', xFeet: 0, zFeet: 0 },
          { areaId: 'b', xFeet: 0, zFeet: 0 },
        ],
      },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan });
  drag(grid, grid.querySelector('[data-area-id="a"]'), [75, 75], [125, 75]);
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/inside each room/i);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toEqual(initialPlan);
});

test('a saved legacy unaligned shaft can still be opened and edited', async () => {
  const initialPlan = {
    version: 1,
    floors,
    areas: [
      { id: 'a', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'floor-2', xFeet: 20, zFeet: 5, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'legacy-ladder',
        kind: 'ladder',
        ends: [
          { areaId: 'a', xFeet: 0, zFeet: 0 },
          { areaId: 'b', xFeet: 0, zFeet: 0 },
        ],
      },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan });
  drag(grid, grid.querySelector('[data-area-id="a"]'), [75, 75], [125, 75]);
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(false);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    areas: [
      { id: 'a', xFeet: 10 },
      { id: 'b', xFeet: 20 },
    ],
    connections: [{ id: 'legacy-ladder', kind: 'ladder' }],
  });
});

test('a saved offset stairway remains intact when its layout is edited', async () => {
  const initialPlan = {
    version: 1,
    floors,
    areas: [
      { id: 'lower', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 25 },
      { id: 'upper', floorId: 'floor-2', xFeet: 20, zFeet: 0, widthFeet: 30, depthFeet: 25 },
    ],
    connections: [
      {
        id: 'legacy-stair',
        kind: 'stairs',
        ends: [
          { areaId: 'lower', xFeet: 0, zFeet: 5 },
          { areaId: 'upper', xFeet: 0, zFeet: 10 },
        ],
      },
    ],
  };
  const { result, dialog } = open({ initialPlan, checkStairLayouts: true });
  dialog.querySelector('[aria-label="Edit floor size"]').click();
  dialog.querySelector('[aria-label="Floor width in squares"]').value = '12';
  dialog.querySelector('[aria-label="Apply floor size"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.connections).toEqual(initialPlan.connections);
  expect(plan.floors[0].gridSize).toEqual({ cols: 12, rows: 10 });
});

test('edits a wall connection type without changing its identity or openings', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [
      { id: 'a', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'floor-1', xFeet: 20, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'entry',
        kind: 'passage',
        ends: [
          { areaId: 'a', side: 'east', offsetFeet: 0 },
          { areaId: 'b', side: 'west', offsetFeet: 5 },
        ],
      },
    ],
  };
  const { result, dialog } = open({ initialPlan });
  dialog.querySelector('[aria-label="Edit selected connection"]').click();
  const type = dialog.querySelector('[aria-label="Edited connection type"]');
  type.value = 'door';
  type.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Apply connection changes"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.connections).toEqual([{ ...initialPlan.connections[0], kind: 'door' }]);
  expect(initialPlan.connections[0].kind).toBe('passage');
});

test('moves a vertical connection with one upper-floor click and preserves its identity', async () => {
  const initialPlan = {
    version: 1,
    floors,
    areas: [
      { id: 'lower', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      { id: 'upper', floorId: 'floor-2', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
    ],
    connections: [
      {
        id: 'shaft',
        kind: 'ladder',
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
      },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan, checkShaftOpenings: true });
  dialog.querySelector('[aria-label="Edit selected connection"]').click();
  const type = dialog.querySelector('[aria-label="Edited connection type"]');
  type.value = 'rope';
  type.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Move selected connection"]').click();
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-2';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  pointer(grid.querySelector('[data-area-id="upper"]'), 'pointerdown', 125, 75);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    connections: [
      {
        id: 'shaft',
        kind: 'rope',
        ends: [
          { areaId: 'lower', xFeet: 10, zFeet: 5 },
          { areaId: 'upper', xFeet: 10, zFeet: 5 },
        ],
      },
    ],
  });
});

test('canceling an in-progress connection edit retains the original connection', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [
      { id: 'a', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'floor-1', xFeet: 20, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'a', side: 'east', offsetFeet: 0 },
          { areaId: 'b', side: 'west', offsetFeet: 0 },
        ],
      },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan });
  dialog.querySelector('[aria-label="Edit selected connection"]').click();
  dialog.querySelector('[aria-label="Move selected connection"]').click();
  pointer(grid.querySelector('[data-area-id="a"]'), 'contextmenu', 100, 75, 2);
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(true);
  dialog.querySelector('[aria-label="Cancel connection edit"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toEqual(initialPlan);
});

test('moving a wall connection validates both walls and retains its identity', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [
      { id: 'a', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'floor-1', xFeet: 20, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'entry',
        kind: 'door',
        ends: [
          { areaId: 'a', side: 'east', offsetFeet: 0 },
          { areaId: 'b', side: 'west', offsetFeet: 0 },
        ],
      },
    ],
  };
  const { result, dialog, grid } = open({ initialPlan });
  dialog.querySelector('[aria-label="Edit selected connection"]').click();
  dialog.querySelector('[aria-label="Move selected connection"]').click();
  pointer(grid.querySelector('[data-area-id="a"]'), 'contextmenu', 100, 75, 2);
  pointer(grid.querySelector('[data-area-id="b"]'), 'contextmenu', 225, 0, 2);
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/opposite/i);
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(true);
  pointer(grid.querySelector('[data-area-id="b"]'), 'contextmenu', 200, 75, 2);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    connections: [
      {
        id: 'entry',
        kind: 'door',
        ends: [
          { areaId: 'a', side: 'east', offsetFeet: 5 },
          { areaId: 'b', side: 'west', offsetFeet: 5 },
        ],
      },
    ],
  });
});

test('editing a stairway changes its physical descent direction without relocating its endpoints', async () => {
  const initialPlan = {
    version: 1,
    floors,
    areas: [
      { id: 'lower', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
      { id: 'upper', floorId: 'floor-2', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
    ],
    connections: [
      {
        id: 'flight',
        kind: 'stairs',
        downDirection: 'north',
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 25, zFeet: 25 })),
      },
    ],
  };
  const { result, dialog } = open({
    gridSize: { cols: 12, rows: 12 },
    initialPlan,
    checkStairLayouts: true,
  });
  dialog.querySelector('[aria-label="Edit selected connection"]').click();
  const direction = dialog.querySelector('[aria-label="Edited direction of descent"]');
  direction.value = 'east';
  dialog.querySelector('[aria-label="Apply connection changes"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.connections[0]).toEqual({ ...initialPlan.connections[0], downDirection: 'east' });
  const path = interiorStairLayout(plan, plan.connections[0]).upperPath;
  expect(path.at(-2).x).toBeGreaterThan(path.at(-1).x);
});

test('removing a selected connection retains other valid links', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [
      { id: 'a', floorId: 'floor-1', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'floor-1', xFeet: 20, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [0, 5].map((offsetFeet, index) => ({
      id: `door-${index + 1}`,
      kind: 'door',
      ends: [
        { areaId: 'a', side: 'east', offsetFeet },
        { areaId: 'b', side: 'west', offsetFeet },
      ],
    })),
  };
  const { result, dialog } = open({ initialPlan });
  const selector = dialog.querySelector('[aria-label="Interior connections"]');
  selector.value = 'door-1';
  dialog.querySelector('[aria-label="Remove selected connection"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.connections).toEqual([initialPlan.connections[1]]);
});

test('rejects mismatched wall directions and permits a corrected connection', async () => {
  const { result, dialog, grid } = open({ floors: [floors[0]] });
  drag(grid, grid, [50, 50], [150, 150]);
  drag(grid, grid, [250, 50], [350, 150]);
  pointer(grid.querySelector('[data-area-id="area-1"]'), 'contextmenu', 150, 75, 2);
  pointer(grid.querySelector('[data-area-id="area-2"]'), 'contextmenu', 275, 50, 2);
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/opposite/i);
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(true);
  pointer(grid.querySelector('[data-area-id="area-2"]'), 'contextmenu', 250, 75, 2);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.connections).toHaveLength(1);
  expect(plan.connections[0].ends.map(({ side }) => side)).toEqual(['east', 'west']);
});

test('allows several distinct openings on the same wall', async () => {
  const { result, dialog, grid } = open({ floors: [floors[0]] });
  drag(grid, grid, [50, 50], [150, 250]);
  drag(grid, grid, [250, 50], [350, 150]);
  drag(grid, grid, [250, 200], [350, 300]);
  pointer(grid.querySelector('[data-area-id="area-1"]'), 'contextmenu', 150, 75, 2);
  pointer(grid.querySelector('[data-area-id="area-2"]'), 'contextmenu', 250, 75, 2);
  pointer(grid.querySelector('[data-area-id="area-1"]'), 'contextmenu', 150, 225, 2);
  pointer(grid.querySelector('[data-area-id="area-3"]'), 'contextmenu', 250, 225, 2);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.connections.map(({ ends }) => ends[0])).toEqual([
    { areaId: 'area-1', side: 'east', offsetFeet: 0 },
    { areaId: 'area-1', side: 'east', offsetFeet: 15 },
  ]);
});

test('a single room can connect outside', async () => {
  const { result, dialog, grid } = open({ floors: [floors[0]] });
  drag(grid, grid, [50, 50], [100, 100]);
  pointer(grid.querySelector('[data-area-id="area-1"]'), 'contextmenu', 50, 75, 2);
  dialog.querySelector('[aria-label="Connect selected wall outside"]').click();
  pointer(grid.querySelector('[data-area-id="area-1"]'), 'contextmenu', 100, 75, 2);
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(true);
  dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    areas: [{ widthFeet: 5, depthFeet: 5 }],
    connections: [{ kind: 'outside', ends: [{ areaId: 'area-1', side: 'west' }] }],
  });
});

test('orders floors by elevation so the lower floor appears as the ghost', async () => {
  const { result, dialog, grid } = open({
    floors: [
      { id: 'upper', elevationFeet: 12.5 },
      { id: 'lower', elevationFeet: -2.5 },
    ],
  });
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  expect(floor.value).toBe('lower');
  drag(grid, grid, [50, 50], [100, 100]);
  floor.value = 'upper';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  expect(grid.querySelector('[data-ghost-area="area-1"]')).not.toBeNull();
  dialog.querySelector('[aria-label="Cancel interior plan"]').click();
  await expect(result).resolves.toBeNull();
});

test('floors can be added and empty floors removed while editing a layout', async () => {
  const { result, dialog, grid } = open({ floors: [floors[0]] });
  drag(grid, grid, [50, 50], [100, 100]);
  pointer(grid.querySelector('[data-area-id="area-1"]'), 'contextmenu', 50, 75, 2);
  dialog.querySelector('[aria-label="Connect selected wall outside"]').click();
  dialog.querySelector('[aria-label="Add interior floor"]').click();
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  expect(floor.value).toBe('floor-2');
  expect(grid.querySelector('[data-ghost-area="area-1"]')).not.toBeNull();
  expect(dialog.querySelector('[aria-label="Use interior plan"]').disabled).toBe(true);
  dialog.querySelector('[aria-label="Remove interior floor"]').click();
  expect(floor.options).toHaveLength(1);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({ floors: [floors[0]] });
});

test('draws and reclassifies deliberate hallway or tunnel areas', async () => {
  const { result, dialog, grid } = open({ floors: [floors[0]] });
  drag(grid, grid, [50, 50], [150, 150]);
  dialog.querySelector('[aria-label="New area type"]').value = 'corridor';
  drag(grid, grid, [250, 50], [350, 150]);
  pointer(grid.querySelector('[data-area-id="area-1"]'), 'contextmenu', 150, 75, 2);
  pointer(grid.querySelector('[data-area-id="area-2"]'), 'contextmenu', 250, 75, 2);
  drag(grid, grid.querySelector('[data-area-id="area-1"]'), [100, 100], [100, 100]);
  const selectedKind = dialog.querySelector('[aria-label="Selected area type"]');
  selectedKind.value = 'corridor';
  selectedKind.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.areas.map(({ kind }) => kind)).toEqual(['corridor', 'corridor']);
});

test('moves and resizes rooms without mutating the original plan', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [{ id: 'room', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 10, depthFeet: 10 }],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }] },
    ],
  };
  const before = JSON.parse(JSON.stringify(initialPlan));
  const { result, dialog, grid } = open({ floors: [floors[0]], initialPlan });
  drag(grid, grid.querySelector('[data-area-id="room"]'), [100, 100], [150, 150]);
  drag(grid, grid.querySelector('[aria-label="Resize room"]'), [200, 200], [250, 250]);
  expect(initialPlan).toEqual(before);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    areas: [{ id: 'room', xFeet: 10, zFeet: 10, widthFeet: 15, depthFeet: 15 }],
  });
});

test('joins overlapping boxes into one room and retains the outside entrance', async () => {
  const { result, dialog, grid } = open({ floors: [floors[0]] });
  drag(grid, grid, [50, 50], [150, 150]);
  drag(grid, grid, [200, 200], [100, 100]);
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/joined/i);
  expect(grid.querySelectorAll('[data-area-id]')).toHaveLength(1);
  pointer(grid.querySelector('[data-area-id="area-1"]'), 'contextmenu', 50, 75, 2);
  dialog.querySelector('[aria-label="Connect selected wall outside"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    areas: [{ id: 'area-1', widthFeet: 15, shape: { parts: [{}, {}] } }],
  });
});

test('draws a snapped circular room', async () => {
  const { result, dialog, grid } = open({ floors: [floors[0]] });
  const shape = dialog.querySelector('[aria-label="New area shape"]');
  shape.value = 'circle';
  drag(grid, grid, [50, 50], [200, 250]);
  expect(grid.querySelector('[data-area-id="area-1"] circle')).not.toBeNull();
  pointer(grid.querySelector('[data-area-id="area-1"]'), 'contextmenu', 125, 50, 2);
  dialog.querySelector('[aria-label="Connect selected wall outside"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    areas: [
      {
        widthFeet: 15,
        depthFeet: 15,
        shape: { parts: [{ kind: 'circle', widthFeet: 15, depthFeet: 15 }] },
      },
    ],
  });
});

test('resizes an individual piece of a joined room without losing its entrance', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [
      {
        id: 'room',
        floorId: 'floor-1',
        xFeet: 5,
        zFeet: 5,
        widthFeet: 20,
        depthFeet: 30,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 10 },
            { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 20 },
          ],
        },
      },
    ],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }] },
    ],
  };
  const { result, dialog, grid } = open({ floors: [floors[0]], initialPlan });
  drag(
    grid,
    grid.querySelector('[data-area-id="room"] [data-part-index="1"]'),
    [100, 250],
    [100, 250]
  );
  const handle = grid.querySelector('[aria-label="Resize room piece"][data-part-index="1"]');
  drag(grid, handle, [150, 350], [200, 350]);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    areas: [{ shape: { parts: [{ widthFeet: 20 }, { widthFeet: 15 }] } }],
    connections: initialPlan.connections,
  });
  expect(initialPlan.areas[0].shape.parts[1].widthFeet).toBe(10);
});

test('moves a joined piece without allowing it to disconnect from the room', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [
      {
        id: 'room',
        floorId: 'floor-1',
        xFeet: 5,
        zFeet: 5,
        widthFeet: 20,
        depthFeet: 30,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 10 },
            { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 20 },
          ],
        },
      },
    ],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }] },
    ],
  };
  const { result, dialog, grid } = open({ floors: [floors[0]], initialPlan });
  const movePiece = (toX) => {
    const piece = grid.querySelector('[data-area-id="room"] [data-part-index="1"]');
    piece.dispatchEvent(
      new MouseEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 250,
        button: 0,
        altKey: true,
      })
    );
    pointer(window, 'pointermove', toX, 250);
    pointer(window, 'pointerup', toX, 250);
  };
  movePiece(350);
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/connected/i);
  movePiece(150);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    areas: [{ shape: { parts: [{ xFeet: 0 }, { xFeet: 5 }] } }],
    connections: initialPlan.connections,
  });
});

test('removes a selected joined piece while preserving the remaining room', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [
      {
        id: 'room',
        floorId: 'floor-1',
        xFeet: 5,
        zFeet: 5,
        widthFeet: 20,
        depthFeet: 30,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 10 },
            { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 20 },
          ],
        },
      },
    ],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }] },
    ],
  };
  const { result, dialog, grid } = open({ floors: [floors[0]], initialPlan });
  drag(
    grid,
    grid.querySelector('[data-area-id="room"] [data-part-index="1"]'),
    [100, 250],
    [100, 250]
  );
  dialog.querySelector('[aria-label="Remove selected room piece"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    areas: [{ widthFeet: 20, depthFeet: 10, shape: { parts: [{ widthFeet: 20, depthFeet: 10 }] } }],
    connections: initialPlan.connections,
  });
});

test('connects an exposed notch wall to an opposite wall', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [
      {
        id: 'room',
        floorId: 'floor-1',
        xFeet: 5,
        zFeet: 5,
        widthFeet: 30,
        depthFeet: 30,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 10 },
            { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 20 },
          ],
        },
      },
      { id: 'vault', floorId: 'floor-1', xFeet: 40, zFeet: 15, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [],
  };
  const { result, dialog, grid } = open({ floors: [floors[0]], initialPlan });
  pointer(grid.querySelector('[data-area-id="room"]'), 'contextmenu', 150, 225, 2);
  pointer(grid.querySelector('[data-area-id="vault"]'), 'contextmenu', 400, 225, 2);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    connections: [
      {
        kind: 'passage',
        ends: [
          { areaId: 'room', side: 'east', offsetFeet: 15, wallFeet: 10 },
          { areaId: 'vault', side: 'west', offsetFeet: 5 },
        ],
      },
    ],
  });
});

test('places a doorway on a curved wall at a snapped grid slot', async () => {
  const { result, dialog, grid } = open({ floors: [floors[0]] });
  dialog.querySelector('[aria-label="New area shape"]').value = 'circle';
  drag(grid, grid, [50, 50], [300, 300]);
  pointer(grid.querySelector('[data-area-id="area-1"]'), 'contextmenu', 263, 263, 2);
  dialog.querySelector('[aria-label="Connect selected wall outside"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  const plan = await result;
  expect(plan.connections[0].ends[0]).toMatchObject({
    side: 'east',
    offsetFeet: 20,
    wallFeet: 20,
  });
});

test('creates a one-way portal between rooms on different floors', async () => {
  const initialPlan = {
    version: 1,
    floors,
    areas: [
      { id: 'a', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'floor-2', xFeet: 20, zFeet: 20, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [],
  };
  const { result, dialog, grid } = open({ initialPlan });
  dialog.querySelector('[aria-label="Connect portal"]').click();
  pointer(grid.querySelector('[data-area-id="a"]'), 'pointerdown', 75, 75);
  dialog.querySelector('[aria-label="One-way portal"]').checked = true;
  const floor = dialog.querySelector('[aria-label="Interior floor"]');
  floor.value = 'floor-2';
  floor.dispatchEvent(new Event('change', { bubbles: true }));
  pointer(grid.querySelector('[data-area-id="b"]'), 'pointerdown', 225, 225);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    connections: [
      {
        kind: 'portal',
        oneWay: true,
        ends: [
          { areaId: 'a', xFeet: 0, zFeet: 0 },
          { areaId: 'b', xFeet: 0, zFeet: 0 },
        ],
      },
    ],
  });
});

test('creates a portal to a selected point on an existing campaign map', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [{ id: 'a', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 10, depthFeet: 10 }],
    connections: [],
  };
  const { result, dialog, grid } = open({
    floors: [floors[0]],
    initialPlan,
    portalMaps: [{ id: 'forest', name: 'Forest', cols: 8, rows: 6 }],
  });
  dialog.querySelector('[aria-label="Connect portal"]').click();
  pointer(grid.querySelector('[data-area-id="a"]'), 'pointerdown', 75, 75);
  const destination = dialog.querySelector('[aria-label="Portal destination"]');
  destination.value = 'map:forest';
  destination.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Portal destination column"]').value = '3';
  dialog.querySelector('[aria-label="Portal destination row"]').value = '4';
  dialog.querySelector('[aria-label="Apply portal destination"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    connections: [
      {
        kind: 'portal',
        oneWay: false,
        ends: [
          { areaId: 'a', xFeet: 0, zFeet: 0 },
          { mapId: 'forest', xFeet: 10, zFeet: 15 },
        ],
      },
    ],
  });
});

test('creates an outside portal using a clicked destination square', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [{ id: 'a', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 10, depthFeet: 10 }],
    connections: [],
  };
  const { result, dialog, grid } = open({ floors: [floors[0]], initialPlan });
  dialog.querySelector('[aria-label="Connect portal"]').click();
  pointer(grid.querySelector('[data-area-id="a"]'), 'pointerdown', 75, 75);
  const destination = dialog.querySelector('[aria-label="Portal destination"]');
  destination.value = 'outside';
  destination.dispatchEvent(new Event('change', { bubbles: true }));
  const targetGrid = dialog.querySelector('[aria-label="Portal destination grid"]');
  targetGrid.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 });
  pointer(targetGrid, 'pointerdown', 55, 35);
  dialog.querySelector('[aria-label="Apply portal destination"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    connections: [
      {
        kind: 'portal',
        oneWay: false,
        ends: [{}, { outside: true, gridSize: { cols: 10, rows: 10 }, xFeet: 10, zFeet: 15 }],
      },
    ],
  });
});

test('allows a one-way portal to enter from an outside map', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [{ id: 'a', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 10, depthFeet: 10 }],
    connections: [],
  };
  const { result, dialog, grid } = open({ floors: [floors[0]], initialPlan });
  dialog.querySelector('[aria-label="Connect portal"]').click();
  pointer(grid.querySelector('[data-area-id="a"]'), 'pointerdown', 75, 75);
  dialog.querySelector('[aria-label="One-way portal"]').checked = true;
  const destination = dialog.querySelector('[aria-label="Portal destination"]');
  destination.value = 'outside';
  destination.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Portal travel direction"]').value = 'inbound';
  dialog.querySelector('[aria-label="Portal destination column"]').value = '3';
  dialog.querySelector('[aria-label="Portal destination row"]').value = '4';
  dialog.querySelector('[aria-label="Apply portal destination"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    connections: [
      {
        kind: 'portal',
        oneWay: true,
        ends: [
          { outside: true, xFeet: 10, zFeet: 15 },
          { areaId: 'a', xFeet: 0, zFeet: 0 },
        ],
      },
    ],
  });
});

test('edits portal direction and moves its endpoints while retaining its identity', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [{ id: 'a', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 15, depthFeet: 15 }],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'a', side: 'west', offsetFeet: 0 }] },
      {
        id: 'portal',
        kind: 'portal',
        oneWay: false,
        ends: [
          { areaId: 'a', xFeet: 0, zFeet: 0 },
          { areaId: 'a', xFeet: 5, zFeet: 5 },
        ],
      },
    ],
  };
  const { result, dialog, grid } = open({ floors: [floors[0]], initialPlan });
  const connections = dialog.querySelector('[aria-label="Interior connections"]');
  connections.value = 'portal';
  connections.dispatchEvent(new Event('change', { bubbles: true }));
  dialog.querySelector('[aria-label="Edit selected connection"]').click();
  dialog.querySelector('[aria-label="Edited portal one-way"]').checked = true;
  dialog.querySelector('[aria-label="Move selected connection"]').click();
  pointer(grid.querySelector('[data-area-id="a"]'), 'pointerdown', 125, 75);
  pointer(grid.querySelector('[data-area-id="a"]'), 'pointerdown', 175, 175);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    connections: [
      { id: 'outside' },
      {
        id: 'portal',
        oneWay: true,
        ends: [
          { xFeet: 5, zFeet: 0 },
          { xFeet: 10, zFeet: 10 },
        ],
      },
    ],
  });
});

test('reverses an existing one-way portal without moving its endpoints', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [{ id: 'a', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 10, depthFeet: 10 }],
    connections: [
      {
        id: 'portal',
        kind: 'portal',
        oneWay: true,
        ends: [
          { areaId: 'a', xFeet: 0, zFeet: 0 },
          { outside: true, gridSize: { cols: 10, rows: 10 }, xFeet: 10, zFeet: 15 },
        ],
      },
    ],
  };
  const { result, dialog } = open({ floors: [floors[0]], initialPlan });
  dialog.querySelector('[aria-label="Edit selected connection"]').click();
  dialog.querySelector('[aria-label="Edited portal direction"]').value = 'reverse';
  dialog.querySelector('[aria-label="Apply connection changes"]').click();
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({
    connections: [{ id: 'portal', oneWay: true, ends: [{ outside: true }, { areaId: 'a' }] }],
  });
});

test('rejects resizing past an existing opening without altering the room', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [{ id: 'room', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 20, depthFeet: 20 }],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'room', side: 'west', offsetFeet: 15 }] },
    ],
  };
  const { result, dialog, grid } = open({ floors: [floors[0]], initialPlan });
  drag(grid, grid.querySelector('[data-area-id="room"]'), [100, 100], [100, 100]);
  drag(grid, grid.querySelector('[aria-label="Resize room"]'), [250, 250], [150, 150]);
  expect(dialog.querySelector('[role="status"]').textContent).toMatch(/opening.*within/i);
  dialog.querySelector('[aria-label="Use interior plan"]').click();
  await expect(result).resolves.toMatchObject({ areas: [{ widthFeet: 20, depthFeet: 20 }] });
});

test('cancels edits without changing an existing layout', async () => {
  const initialPlan = {
    version: 1,
    floors: [floors[0]],
    areas: [{ id: 'room', floorId: 'floor-1', xFeet: 5, zFeet: 5, widthFeet: 5, depthFeet: 5 }],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }] },
    ],
  };
  const before = JSON.parse(JSON.stringify(initialPlan));
  const { result, dialog, grid } = open({ floors: [floors[0]], initialPlan });
  drag(grid, grid.querySelector('[data-area-id="room"]'), [75, 75], [125, 125]);
  dialog.querySelector('[aria-label="Cancel interior plan"]').click();
  await expect(result).resolves.toBeNull();
  expect(initialPlan).toEqual(before);
});
