import { buildLocationOverview } from '../../../src/campaigns/LocationOverview.js';

function map(id, locationId, { cols = 10, rows = 8, y = 0, quarterTurns = 0 } = {}) {
  return {
    id,
    name: id,
    locationId,
    grid: { cols, rows },
    originFeet: { x: 0, y, z: 0 },
    quarterTurns,
  };
}

test('a location overview connects cavern chambers without including outside or unrelated locations', () => {
  const scene = {
    maps: [
      map('main', 'main'),
      map('chamber', 'chamber', { cols: 6, rows: 8, quarterTurns: 1 }),
      map('upper', 'main', { y: 12 }),
      map('outside', 'outside'),
      map('unrelated', 'unrelated'),
    ],
    connections: [
      {
        id: 'stairs',
        name: 'Upper stairs',
        kind: 'stairs',
        ends: [
          { mapId: 'main', positionFeet: { x: 5, y: 0, z: 5 } },
          { mapId: 'upper', positionFeet: { x: 5, y: 0, z: 5 } },
        ],
      },
    ],
    logicalPassages: [
      {
        id: 'connected',
        kind: 'chamber',
        ends: [
          { mapId: 'main', side: 'east' },
          { mapId: 'chamber', side: 'west' },
        ],
      },
      {
        id: 'outside',
        kind: 'outside',
        ends: [
          { mapId: 'main', side: 'west' },
          { mapId: 'outside', side: 'east' },
        ],
      },
    ],
  };
  const before = JSON.parse(JSON.stringify(scene));
  const overview = buildLocationOverview(scene, 'main');
  expect(overview.nodes.map(({ id }) => id).sort()).toEqual(['chamber', 'main', 'upper']);
  expect(overview.edges.map(({ id, kind }) => [id, kind])).toEqual([
    ['connected', 'passage'],
    ['stairs', 'stairs'],
  ]);
  expect(overview.levels.map(({ level }) => level)).toEqual([12, 0]);
  const main = overview.nodes.find(({ id }) => id === 'main');
  const chamber = overview.nodes.find(({ id }) => id === 'chamber');
  expect(chamber.width).toBe(80);
  expect(chamber.height).toBe(60);
  expect(
    chamber.x >= main.x + main.width ||
      main.x >= chamber.x + chamber.width ||
      chamber.y >= main.y + main.height ||
      main.y >= chamber.y + chamber.height
  ).toBe(true);
  expect(
    overview.edges.every((edge) => edge.points.every(({ x, y }) => Number.isFinite(x + y)))
  ).toBe(true);
  expect(scene).toEqual(before);
  expect(buildLocationOverview(JSON.parse(JSON.stringify(scene)), 'main')).toEqual(overview);
  expect(buildLocationOverview(scene, 'chamber')).toEqual(overview);
});

test('a requested location must exist', () => {
  expect(() => buildLocationOverview({ maps: [map('a', 'one')] }, 'missing')).toThrow(
    /selected location/i
  );
});

test('overview links use each positioned opening rather than the center of the wall', () => {
  const scene = {
    maps: [map('a', 'one'), map('b', 'two')],
    logicalPassages: [0, 15].map((offsetFeet) => ({
      id: `link-${offsetFeet}`,
      kind: 'chamber',
      ends: [
        { mapId: 'a', side: 'east', offsetFeet },
        { mapId: 'b', side: 'west', offsetFeet },
      ],
    })),
  };
  const edges = buildLocationOverview(scene, 'one').edges;
  expect(edges).toHaveLength(2);
  expect(edges[1].points[0].y - edges[0].points[0].y).toBe(30);
  expect(edges[1].points[1].y - edges[0].points[1].y).toBe(30);
});

test('a logical door includes its connected room and is identified as a door', () => {
  const scene = {
    maps: [map('a', 'one'), map('b', 'two')],
    logicalPassages: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { mapId: 'a', side: 'east', offsetFeet: 0 },
          { mapId: 'b', side: 'west', offsetFeet: 0 },
        ],
      },
    ],
  };
  const overview = buildLocationOverview(scene, 'one');
  expect(overview.nodes.map(({ id }) => id)).toEqual(['a', 'b']);
  expect(overview.edges).toEqual([expect.objectContaining({ id: 'door', kind: 'door' })]);
});

test('a vertical logical connection includes its destination on the correct level', () => {
  const scene = {
    maps: [map('lower', 'one'), map('upper', 'two', { y: 10 })],
    logicalPassages: [
      {
        version: 3,
        id: 'ladder',
        kind: 'ladder',
        ends: [
          { mapId: 'lower', xFeet: 5, zFeet: 10 },
          { mapId: 'upper', xFeet: 15, zFeet: 20 },
        ],
      },
    ],
  };
  const overview = buildLocationOverview(scene, 'one');
  expect(overview.nodes.map(({ id }) => id)).toEqual(['lower', 'upper']);
  expect(overview.levels.map(({ level }) => level)).toEqual([10, 0]);
  expect(overview.edges).toEqual([
    expect.objectContaining({ id: 'ladder', kind: 'ladder', points: expect.any(Array) }),
  ]);
});

test('four floors use the available overview width without overlapping', () => {
  const scene = {
    maps: [0, 10, 20, 30].map((y, index) =>
      map(`floor-${index}`, 'one', { cols: 20, rows: 20, y })
    ),
  };
  const overview = buildLocationOverview(scene, 'one', { aspectRatio: 1 });
  const vertical = buildLocationOverview(scene, 'one', { aspectRatio: 0.1 });
  const fit = (layout) => Math.min(600 / layout.width, 600 / layout.height);
  expect(fit(overview)).toBeGreaterThan(fit(vertical) * 1.5);
  expect(new Set(overview.nodes.map(({ x }) => x)).size).toBeGreaterThan(1);
  expect(new Set(overview.nodes.map(({ y }) => y)).size).toBeGreaterThan(1);
  for (const [index, first] of overview.nodes.entries())
    for (const second of overview.nodes.slice(index + 1))
      expect(
        first.x + first.width <= second.x ||
          second.x + second.width <= first.x ||
          first.y + first.height <= second.y ||
          second.y + second.height <= first.y
      ).toBe(true);
});

test('a saved interior overview retains the deliberate plan positions and diagram gaps', () => {
  const scene = {
    maps: [map('a', 'one'), map('b', 'two'), map('c', 'three')],
    logicalPassages: [
      {
        id: 'ab',
        kind: 'chamber',
        ends: [
          { mapId: 'a', side: 'east', offsetFeet: 0 },
          { mapId: 'b', side: 'west', offsetFeet: 0 },
        ],
      },
      {
        id: 'ac',
        kind: 'door',
        ends: [
          { mapId: 'a', side: 'south', offsetFeet: 0 },
          { mapId: 'c', side: 'north', offsetFeet: 0 },
        ],
      },
    ],
    interiorLayouts: [
      {
        areas: [
          { areaId: 'room-a', mapId: 'a' },
          { areaId: 'room-b', mapId: 'b' },
          { areaId: 'room-c', mapId: 'c' },
        ],
        plan: {
          areas: [
            { id: 'room-a', xFeet: 0, zFeet: 0 },
            { id: 'room-b', xFeet: 100, zFeet: 15 },
            { id: 'room-c', xFeet: 10, zFeet: 75 },
          ],
        },
      },
    ],
  };
  const overview = buildLocationOverview(scene, 'one');
  const a = overview.nodes.find(({ id }) => id === 'a');
  const b = overview.nodes.find(({ id }) => id === 'b');
  const c = overview.nodes.find(({ id }) => id === 'c');
  expect([b.x - a.x, b.y - a.y]).toEqual([200, 30]);
  expect([c.x - a.x, c.y - a.y]).toEqual([20, 150]);
  expect(overview.edges.map(({ id }) => id)).toEqual(['ab', 'ac']);
});

test('portal links include external maps without disturbing planned room positions', () => {
  const scene = {
    maps: [map('a', 'one'), map('b', 'two'), map('outside', 'outside')],
    logicalPassages: [
      {
        id: 'door',
        kind: 'chamber',
        ends: [
          { mapId: 'a', side: 'east', offsetFeet: 0 },
          { mapId: 'b', side: 'west', offsetFeet: 0 },
        ],
      },
      {
        id: 'portal',
        kind: 'portal',
        ends: [
          { mapId: 'a', xFeet: 5, zFeet: 5 },
          { mapId: 'outside', xFeet: 10, zFeet: 15 },
        ],
      },
    ],
    interiorLayouts: [
      {
        areas: [
          { areaId: 'room-a', mapId: 'a' },
          { areaId: 'room-b', mapId: 'b' },
        ],
        plan: {
          areas: [
            { id: 'room-a', xFeet: 0, zFeet: 0 },
            { id: 'room-b', xFeet: 100, zFeet: 15 },
          ],
        },
      },
    ],
  };
  const overview = buildLocationOverview(scene, 'one');
  const a = overview.nodes.find(({ id }) => id === 'a');
  const b = overview.nodes.find(({ id }) => id === 'b');
  expect([b.x - a.x, b.y - a.y]).toEqual([200, 30]);
  expect(overview.nodes.some(({ id }) => id === 'outside')).toBe(true);
  expect(overview.edges.find(({ id }) => id === 'portal').points).toHaveLength(2);
});

test('very different area sizes can be arranged without overlapping', () => {
  const scene = {
    maps: [
      map('a', 'one', { cols: 100, rows: 100 }),
      map('b', 'one', { cols: 100, rows: 100 }),
      map('c', 'one', { cols: 5, rows: 5 }),
    ],
    connections: ['b', 'c'].map((target) => ({
      id: target,
      name: target,
      kind: 'opening',
      ends: [
        { mapId: 'a', positionFeet: { x: 499, y: 0, z: 250 } },
        { mapId: target, positionFeet: { x: 1, y: 0, z: target === 'b' ? 250 : 12.5 } },
      ],
    })),
  };
  const overview = buildLocationOverview(scene, 'one');
  for (const [index, first] of overview.nodes.entries())
    for (const second of overview.nodes.slice(index + 1))
      expect(
        first.x + first.width <= second.x ||
          second.x + second.width <= first.x ||
          first.y + first.height <= second.y ||
          second.y + second.height <= first.y
      ).toBe(true);
});

test('repeated windows do not obscure clearer area connections', () => {
  const end = (mapId) => ({ mapId, positionFeet: { x: 5, y: 0, z: 5 } });
  const scene = {
    maps: [map('outside', 'one'), map('inside', 'one'), map('upper', 'one', { y: 10 })],
    connections: [
      { id: 'door', name: 'Door', kind: 'door', ends: [end('outside'), end('inside')] },
      { id: 'window-1', name: 'Window', kind: 'window', ends: [end('outside'), end('inside')] },
      { id: 'window-2', name: 'Window', kind: 'window', ends: [end('outside'), end('upper')] },
      { id: 'window-3', name: 'Window', kind: 'window', ends: [end('outside'), end('upper')] },
    ],
  };
  const edges = buildLocationOverview(scene, 'one').edges;
  expect(edges.map(({ id }) => id)).toEqual(['door', 'window-2']);
  expect(edges.find(({ id }) => id === 'window-2').name).toBe('Window access (2 openings)');
});
