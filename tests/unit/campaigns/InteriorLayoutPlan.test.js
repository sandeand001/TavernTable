import { validateInteriorLayout } from '../../../src/campaigns/InteriorLayoutPlan.js';
import { joinInteriorArea } from '../../../src/campaigns/InteriorAreaShape.js';

function layout() {
  return {
    version: 1,
    floors: [
      { id: 'ground', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 30 },
      { id: 'b', floorId: 'ground', xFeet: 40, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      { id: 'c', floorId: 'ground', xFeet: 40, zFeet: 30, widthFeet: 10, depthFeet: 10 },
      { id: 'd', floorId: 'upper', xFeet: 5, zFeet: 0, widthFeet: 15, depthFeet: 20 },
    ],
    connections: [
      {
        id: 'door-b',
        kind: 'door',
        ends: [
          { areaId: 'a', side: 'east', offsetFeet: 0 },
          { areaId: 'b', side: 'west', offsetFeet: 0 },
        ],
      },
      {
        id: 'door-c',
        kind: 'passage',
        ends: [
          { areaId: 'a', side: 'east', offsetFeet: 10 },
          { areaId: 'c', side: 'west', offsetFeet: 0 },
        ],
      },
      {
        id: 'spiral',
        kind: 'spiral-stairs',
        ends: [
          { areaId: 'a', xFeet: 5, zFeet: 5 },
          { areaId: 'd', xFeet: 5, zFeet: 5 },
        ],
      },
    ],
  };
}

test('a complete layout allows logical gaps, multiple wall links and connected floors', () => {
  const plan = layout();
  const before = JSON.parse(JSON.stringify(plan));
  expect(validateInteriorLayout(plan)).toBe(plan);
  expect(plan).toEqual(before);
});

test('wall links require opposite sides and distinct five-foot openings', () => {
  const wrongSide = layout();
  wrongSide.connections[0].ends[1].side = 'north';
  expect(() => validateInteriorLayout(wrongSide)).toThrow(/opposite/i);

  const reusedOpening = layout();
  reusedOpening.connections[1].ends[0].offsetFeet = 0;
  expect(() => validateInteriorLayout(reusedOpening)).toThrow(/opening.*already/i);
});

test('every room and floor must be connected before generation', () => {
  const disconnected = layout();
  disconnected.connections.pop();
  expect(() => validateInteriorLayout(disconnected)).toThrow(/connect.*room/i);

  const emptyFloor = layout();
  emptyFloor.floors.push({ id: 'empty', elevationFeet: 20 });
  expect(() => validateInteriorLayout(emptyFloor)).toThrow(/floor.*room/i);
});

test('a single-room interior requires an outside entrance', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [{ id: 'a', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 5 }],
    connections: [],
  };
  expect(() => validateInteriorLayout(plan)).toThrow(/outside/i);
  plan.connections.push({
    id: 'entrance',
    kind: 'outside',
    ends: [{ areaId: 'a', side: 'south', offsetFeet: 0 }],
  });
  expect(validateInteriorLayout(plan)).toBe(plan);
});

test('room boxes and connection locations use five-foot increments', () => {
  const fractionalRoom = layout();
  fractionalRoom.areas[0].widthFeet = 22.5;
  expect(() => validateInteriorLayout(fractionalRoom)).toThrow(/five-foot/i);

  const fractionalOpening = layout();
  fractionalOpening.connections[0].ends[0].offsetFeet = 2.5;
  expect(() => validateInteriorLayout(fractionalOpening)).toThrow(/five-foot/i);
});

test('areas distinguish rooms and corridors without changing the existing default', () => {
  const plan = layout();
  plan.areas[1].kind = 'corridor';
  expect(validateInteriorLayout(plan)).toBe(plan);
  plan.areas[1].kind = 'unknown';
  expect(() => validateInteriorLayout(plan)).toThrow(/room/i);
});

test('floor elevations may differ by non-grid heights but must remain distinct and finite', () => {
  const plan = layout();
  plan.floors[1].elevationFeet = 12.5;
  expect(validateInteriorLayout(plan)).toBe(plan);
  plan.floors[1].elevationFeet = 0;
  expect(() => validateInteriorLayout(plan)).toThrow(/distinct floors/i);
  plan.floors[1].elevationFeet = Infinity;
  expect(() => validateInteriorLayout(plan)).toThrow(/floors/i);
});

test('individual floor sizes bound their rooms without changing legacy layouts', () => {
  const plan = layout();
  plan.floors[0].gridSize = { cols: 12, rows: 8 };
  plan.floors[1].gridSize = { cols: 5, rows: 5 };
  expect(validateInteriorLayout(plan)).toBe(plan);
  plan.floors[0].gridSize.cols = 9;
  expect(() => validateInteriorLayout(plan)).toThrow(/floor.*size|within.*floor/i);
  plan.floors[0].gridSize.cols = 12.5;
  expect(() => validateInteriorLayout(plan)).toThrow(/floor.*size/i);
});

test('floor and room biome overrides accept only supported interior variants', () => {
  const plan = layout();
  plan.floors[0].biomeKey = 'cavern';
  plan.areas[1].biomeKey = 'dungeon';
  expect(validateInteriorLayout(plan)).toBe(plan);
  plan.areas[1].biomeKey = 'ocean';
  expect(() => validateInteriorLayout(plan)).toThrow(/room|biome/i);
  delete plan.areas[1].biomeKey;
  plan.floors[0].biomeKey = 'ocean';
  expect(() => validateInteriorLayout(plan)).toThrow(/floor|biome/i);
});

test('vertical links must connect different floors and land inside both rooms', () => {
  const sameFloor = layout();
  sameFloor.connections[2].ends[1].areaId = 'b';
  expect(() => validateInteriorLayout(sameFloor)).toThrow(/different floors/i);

  const outsideRoom = layout();
  outsideRoom.connections[2].ends[1].xFeet = 15;
  expect(() => validateInteriorLayout(outsideRoom)).toThrow(/inside.*room/i);
});

test.each(['stairs', 'spiral-stairs', 'ladder', 'rope', 'ramp', 'trap-door'])(
  '%s can connect rooms on different floors',
  (kind) => {
    const plan = layout();
    plan.connections[2].kind = kind;
    expect(validateInteriorLayout(plan)).toBe(plan);
  }
);

test('a chosen descent direction is cardinal, directional and aligned across floors', () => {
  const plan = layout();
  const flight = plan.connections[2];
  flight.ends[1].xFeet = 0;
  flight.downDirection = 'north';
  expect(validateInteriorLayout(plan)).toBe(plan);
  flight.downDirection = 'northwest';
  expect(() => validateInteriorLayout(plan)).toThrow(/connection/i);
  flight.downDirection = 'east';
  flight.ends[1].xFeet = 5;
  expect(() => validateInteriorLayout(plan)).toThrow(/align/i);
  flight.ends[1].xFeet = 0;
  flight.kind = 'ladder';
  expect(() => validateInteriorLayout(plan)).toThrow(/connection/i);
});

test('the authored straight stair profile applies only to stairs', () => {
  const plan = layout();
  const flight = plan.connections[2];
  flight.kind = 'stairs';
  flight.stairProfile = 'hearthfold-straight';
  expect(validateInteriorLayout(plan)).toBe(plan);
  flight.kind = 'spiral-stairs';
  expect(() => validateInteriorLayout(plan)).toThrow(/connection/i);
  flight.kind = 'stairs';
  flight.stairProfile = 'unknown';
  expect(() => validateInteriorLayout(plan)).toThrow(/connection/i);
});

test('incomplete drafts can be edited but cannot be generated', () => {
  const draft = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [],
    connections: [],
  };
  expect(validateInteriorLayout(draft, { requireComplete: false })).toBe(draft);
  expect(() => validateInteriorLayout(draft)).toThrow(/room/i);
});

test('rooms on the same floor cannot overlap', () => {
  const plan = layout();
  plan.areas[1].xFeet = 15;
  expect(() => validateInteriorLayout(plan)).toThrow(/overlap/i);
});

test('a joined L-shaped room accepts floor connections only within its actual footprint', () => {
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      {
        id: 'lower-room',
        floorId: 'lower',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 30,
        depthFeet: 30,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 10 },
            { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 20 },
          ],
        },
      },
      { id: 'upper-room', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 30 },
    ],
    connections: [
      {
        id: 'ladder',
        kind: 'ladder',
        ends: [
          { areaId: 'lower-room', xFeet: 5, zFeet: 15 },
          { areaId: 'upper-room', xFeet: 5, zFeet: 15 },
        ],
      },
    ],
  };
  expect(validateInteriorLayout(plan)).toBe(plan);
  plan.connections[0].ends[0] = { areaId: 'lower-room', xFeet: 20, zFeet: 20 };
  expect(() => validateInteriorLayout(plan)).toThrow(/inside.*room/i);
});

test('joined shape pieces must share more than a corner and circles remain round', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'a',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 20,
        depthFeet: 20,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
            { kind: 'rectangle', xFeet: 10, zFeet: 10, widthFeet: 10, depthFeet: 10 },
          ],
        },
      },
    ],
    connections: [],
  };
  expect(() => validateInteriorLayout(plan, { requireComplete: false })).toThrow(/connected/i);
  plan.areas[0].shape.parts = [
    { kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 15 },
  ];
  expect(() => validateInteriorLayout(plan, { requireComplete: false })).toThrow(/shape/i);
  plan.areas[0].shape.parts[0].depthFeet = 20;
  expect(validateInteriorLayout(plan, { requireComplete: false })).toBe(plan);
  plan.areas[0].shape.version = 2;
  expect(() => validateInteriorLayout(plan, { requireComplete: false })).toThrow(/shape/i);
});

test('touching boxes join into one room, while corner-only contact stays separate', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [{ id: 'a', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 }],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'a', side: 'west', offsetFeet: 0 }] },
    ],
  };
  const piece = { id: 'b', floorId: 'ground', xFeet: 10, zFeet: 5, widthFeet: 10, depthFeet: 10 };
  const merged = joinInteriorArea(plan, piece);
  expect(merged.plan.areas).toHaveLength(1);
  expect(merged.plan.areas[0]).toMatchObject({
    id: 'a',
    widthFeet: 20,
    depthFeet: 15,
    shape: {
      parts: [
        { xFeet: 0, zFeet: 0 },
        { xFeet: 10, zFeet: 5 },
      ],
    },
  });
  expect(validateInteriorLayout(merged.plan)).toBe(merged.plan);
  const corner = joinInteriorArea(plan, { ...piece, zFeet: 10 });
  expect(corner.plan.areas).toHaveLength(2);
  expect(plan.areas).toHaveLength(1);
});

test('portals connect arbitrary room points or a new outside map with explicit direction', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [{ id: 'a', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 }],
    connections: [
      {
        id: 'portal',
        kind: 'portal',
        oneWay: true,
        ends: [
          { areaId: 'a', xFeet: 0, zFeet: 0 },
          { outside: true, gridSize: { cols: 5, rows: 5 }, xFeet: 10, zFeet: 15 },
        ],
      },
    ],
  };
  expect(validateInteriorLayout(plan)).toBe(plan);
  plan.connections[0].ends[1] = { areaId: 'a', xFeet: 5, zFeet: 5 };
  plan.connections.push({
    id: 'outside',
    kind: 'outside',
    ends: [{ areaId: 'a', side: 'west', offsetFeet: 0 }],
  });
  expect(validateInteriorLayout(plan)).toBe(plan);
  plan.connections[0].ends[1].xFeet = 0;
  plan.connections[0].ends[1].zFeet = 0;
  expect(() => validateInteriorLayout(plan)).toThrow(/distinct|different/i);
});
