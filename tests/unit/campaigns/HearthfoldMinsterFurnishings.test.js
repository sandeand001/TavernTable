import source from '../../../assets/data/native-castles/v1/manor.json';
import { getHearthfoldAsset } from '../../../src/config/assets/HearthfoldAssets.js';
import { MINSTER_FLOORS, MINSTER_JOINS } from '../../../src/config/assets/HearthfoldMinsterPlan.js';
import { castleContains } from '../../../src/campaigns/HearthfoldCastleAssembly.js';
import { joinMinsterRooms, minsterFloor } from '../../../src/campaigns/HearthfoldMinsterRooms.js';
import { furnishMinster } from '../../../src/campaigns/HearthfoldMinsterFurnishings.js';

const ring = 'HF_Cas_Chandelier_Iron_Ring_01';
const sconce = 'HF_Fur_Sconce_Wall_Brass_01';
const lantern = 'HF_Int_Lantern_Wall_Bracket_01';
const lights = new Set([ring, sconce, lantern]);
const provisions = new Set([
  'HF_Fur_Bread_Board_01',
  'HF_Fur_Bowls_Set_01',
  'HF_Fur_Mugs_Set_01',
  'HF_Int_Jug_Stoneware_01',
  'HF_Int_Roast_Platter_01',
  'HF_Mkt_Basket_Veg_01',
  'HF_Mkt_Bread_Pile_01',
  'HF_Mkt_Cheese_Wheel_01',
  'HF_Mkt_Crate_Apples_01',
  'HF_Mkt_Fish_Tray_01',
]);
const pieces = [];
const inZone = (id, name) => pieces.filter((p) => p.zone === id && p.name === name);
let rooms;

beforeAll(() => {
  // Unstaged floor fixture: one world unit per metre. No campaign or exterior.
  const owner = {
    id: 'fixture',
    locationId: 'town',
    originFeet: { x: 0, y: 0, z: 0 },
    quarterTurns: 0,
    grid: { tileWorldSize: 1.5 },
    terrain: { seed: 1, worldElevationUnit: 0.3, elevationScale: 1 },
  };
  rooms = new Map(MINSTER_FLOORS.flatMap((floor) => minsterFloor(owner, floor)));
  for (const join of MINSTER_JOINS) joinMinsterRooms({ connections: [] }, rooms, join);
  furnishMinster({ rooms }, source);
  for (const { zones } of MINSTER_FLOORS) {
    const { state } = rooms.get(zones[0].id);
    for (const part of state.map.terrain.placeables) {
      const x = (state.frame.x + 5 * (part.gridX + part.gridOffsetX + 0.5)) * 0.3;
      const z = (state.frame.z + 5 * (part.gridY + part.gridOffsetY + 0.5)) * 0.3;
      const zone = zones.find(({ id }) => castleContains(rooms.get(id).room.points, [x, z]));
      const { source: name } = getHearthfoldAsset(part.modelKey);
      pieces.push({ state, part, zone: zone.id, name, x, z, y: part.heightOffset });
    }
  }
});

test('shared boards carry one fitted programme, including private rooms, stock and the alarm', () => {
  const planned = pieces.filter(({ name }) => !lights.has(name) && !provisions.has(name));
  expect(planned).toHaveLength(984);
  expect(new Set(planned.map((p) => p.zone)).size).toBe(93);
  expect(new Set(planned.map((p) => p.state)).size).toBe(54);
  for (const id of ['p1', 'p2']) expect(inZone(id, 'HF_Fur_Bed_Single_01')).toHaveLength(4);
  expect(inZone('guard3', 'HF_Fur_Bed_Bunk_01')).toHaveLength(6);
  expect(inZone('west3', 'HF_Int_Bed_FourPoster_Drapes_01')).toHaveLength(1);
  expect(inZone('weaver', 'HF_Fur_Bed_Double_01')).toHaveLength(1);
  for (const id of ['grain', 'grain3'])
    expect(inZone(id, 'HF_Mkt_Grain_Sack_Open_01')).toHaveLength(36);
  expect(inZone('laundry', 'HF_Fur_Chest_Blanket_01')).toHaveLength(3);
  for (const id of ['hot', 'bulk']) {
    const [stove] = inZone(id, 'HF_Fur_Stove_Iron_01');
    expect(stove.y).toBeCloseTo(0);
    expect(Math.sin(stove.part.angleRadians)).toBeCloseTo(1);
    expect(solid(stove, 0, -0.449, 1.95)).toBe(true);
    expect(solid(stove, 0, -0.444, 1.95)).toBe(false);
  }
  expect(planned.some(({ name }) => name === 'HF_Cmp_Siege_Ladder_01')).toBe(false);
  const [bell] = inZone('bell8', 'HF_Cas_Bell_Alarm_Frame_01');
  const { position, quaternion } = source.recipe.upperFloors
    .flatMap((f) => f.sourceRecipe)
    .find((p) => p.name === bell.name);
  const [x, z] = rooms.get('bell8').transform([position[0], position[2]]);
  expect(bell.x).toBeCloseTo(x);
  expect(bell.z).toBeCloseTo(z);
  expect(bell.y + bell.state.elevation).toBeCloseTo(position[1]);
  expect(bell.part.angleRadians).toBeCloseTo(2 * Math.atan2(quaternion[1], quaternion[3]));
});

test('market-day goods sit on the sales and prep tables, leaving the working aisles clear', () => {
  const displays = ['market', 'hall'].flatMap((id) => inZone(id, 'HF_Int_Table_Sales_Planked_01'));
  const prep = ['soup', 'bake', 'bulk', 'hot'].flatMap((id) =>
    inZone(id, 'HF_Fur_Table_Trestle_01')
  );
  const goods = pieces.filter(({ name }) => provisions.has(name));
  const pairs = new Set();
  for (const table of [...displays, ...prep]) {
    const items = goods.filter(
      (item) => item.zone === table.zone && Math.hypot(item.x - table.x, item.z - table.z) < 0.6
    );
    expect(items).toHaveLength(2);
    const [a, b] = items;
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.64);
    for (const item of items) {
      expect(item.part.type).toBe('path');
      expect(item.y).toBeCloseTo(displays.includes(table) ? 0.8 : 0.7606, 3);
    }
    if (table.zone === 'market') pairs.add([a.name, b.name].sort().join('/'));
  }
  expect(pairs.size).toBe(4);
  expect(goods).toHaveLength(2 * (displays.length + prep.length));
});

test('the raised throne faces the procession and four complete tables face inwards', () => {
  const [throne] = inZone('hall', 'HF_Cas_Throne_Royal_01');
  const [dais] = inZone('hall', 'HF_Cas_Dais_Throne_01');
  expect(throne.x).toBeCloseTo(dais.x);
  expect(throne.y - dais.y).toBeCloseTo(0.454, 3);
  for (const { part } of [throne, dais]) {
    expect(Math.cos(part.angleRadians)).toBeCloseTo(1);
    expect(part.persistedScale).toEqual({ x: 2, y: 2, z: 2 });
  }
  const tables = inZone('hall', 'HF_Cas_Table_Feast_Long_01');
  const chairs = inZone('hall', 'HF_Fur_Chair_LadderBack_01');
  const rings = inZone('hall', ring);
  expect(tables).toHaveLength(4);
  expect(chairs).toHaveLength(32);
  expect(rings).toHaveLength(4);
  for (const table of tables) {
    const facing = chairs.filter(
      ({ x, z, part }) =>
        Math.abs(table.x - x) < 2.5 &&
        Math.abs(table.z - z) < 1.3 &&
        (table.z - z) * Math.cos(part.angleRadians) > 0
    );
    expect(facing).toHaveLength(8);
    expect(rings.some(({ x, z }) => Math.hypot(table.x - x, table.z - z) < 0.001)).toBe(true);
  }
  for (const tray of inZone('hall', 'HF_Fur_Candle_Set_Table_Trio_01'))
    expect(tray.y).toBeCloseTo(0.807, 3);
});

function footprints(id, name) {
  // The till isn't in the packet. Use the original counter including its overhang.
  const { min, max } =
    name === 'HF_Int_Counter_Store_Till_01'
      ? { min: [-1.14, 0, -0.5275], max: [1.130013, 1.14, 0.4] }
      : source.models.find((model) => model.source === name);
  return inZone(id, name).map(({ x, z, part }) => {
    const c = Math.cos(part.angleRadians);
    const s = Math.sin(part.angleRadians);
    const dx = [min[0], max[0]].flatMap((u) => [min[2], max[2]].map((v) => x + u * c + v * s));
    const dz = [min[0], max[0]].flatMap((u) => [min[2], max[2]].map((v) => z - u * s + v * c));
    return { l: Math.min(...dx), r: Math.max(...dx), s: Math.min(...dz), n: Math.max(...dz) };
  });
}

test('five feet remain through the narrow turns leading to the working faces of shelves', () => {
  const clear = (first, second) => {
    expect(first.length).toBeGreaterThan(0);
    expect(second.length).toBeGreaterThan(0);
    for (const a of first)
      for (const b of second) {
        const dx = Math.max(0, a.l - b.r, b.l - a.r);
        const dz = Math.max(0, a.s - b.n, b.s - a.n);
        expect(Math.hypot(dx, dz)).toBeGreaterThanOrEqual(1.5);
      }
  };
  const shelves = 'HF_Fur_Bookshelf_Full_01';
  const chairs = 'HF_Fur_Chair_LadderBack_01';
  const desks = footprints('sRef', 'HF_Fur_Desk_Writing_01');
  clear([desks.reduce((a, b) => (a.n > b.n ? a : b))], footprints('sRef', shelves));
  clear(footprints('count', 'HF_Int_Counter_Store_Till_01'), footprints('count', shelves));
  clear(footprints('dine', chairs), footprints('dine', 'HF_Int_Larder_Shelf_Jars_01'));
  clear(footprints('dine', chairs), footprints('dine', 'HF_Fur_Bench_Settle_01'));
  // The open school library leaf projects 1.68 m into the bay, along -X.
  const join = MINSTER_JOINS.find(({ a }) => a === 'tBooks');
  const [x, z] = rooms.get(join.a).transform([join.x, join.z]);
  clear(footprints('tBooks', chairs), [{ l: x - 1.68, r: x, s: z + 0.805, n: z + 0.875 }]);
});

function solid({ state, part, x, z, y }, along, depth, height) {
  const c = Math.cos(part.angleRadians);
  const s = Math.sin(part.angleRadians);
  const u = (x + c * along + s * depth) / 0.3 - state.frame.x;
  const v = (z - s * along + c * depth) / 0.3 - state.frame.z;
  const h = (y + height) / 0.3;
  return state.geometry.getSolidSpansAt(u, v).some(({ top, bottom }) => bottom < h && h < top);
}

test('each occupied zone is lit and rear plates, tapestry hooks and chain tips meet real solids', () => {
  const fixtures = pieces.filter(({ name }) => lights.has(name));
  expect(new Set(fixtures.map(({ zone }) => zone))).toEqual(new Set(rooms.keys()));
  for (const fixture of fixtures) {
    expect(fixture.part.type).toBe('path');
    if (fixture.name === ring) {
      expect(solid(fixture, 0, 0, 0.002)).toBe(true);
      expect(solid(fixture, 0, 0, -0.002)).toBe(false);
    } else {
      const [back, height] = fixture.name === sconce ? [-0.009, 0.15] : [0, 0.4];
      expect(solid(fixture, 0, back - 0.002, height)).toBe(true);
      expect(solid(fixture, 0, back + 0.002, height)).toBe(false);
    }
  }
  const banners = pieces.filter(({ name }) => name === 'HF_Cas_Tapestry_Heraldic_01');
  expect(banners).toHaveLength(5);
  for (const banner of banners)
    for (const hook of [-0.73, 0.73]) expect(solid(banner, hook, -0.002, 2.854)).toBe(true);
});
