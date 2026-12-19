import { minsterFurnishingKit } from '../config/assets/HearthfoldMinsterFurnishingKit.js';
import { MINSTER_FLOORS, MINSTER_INSIDE } from '../config/assets/HearthfoldMinsterPlan.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { castleContains, castlePoint } from './HearthfoldCastleAssembly.js';

// The original chairs, shelving, hearths and dais all present their fronts on +Z.
const north = 0;
const east = Math.PI / 2;
const south = Math.PI;
const west = -east;
const lining = 0.13;
const partition = 0.16;

// Native working surfaces, not bounding-box heights (particularly the desk
// pigeonholes and dais finials). The candle tray spans two trestle planks.
const top = {
  desk: 0.772,
  oak: 0.783,
  show: 0.8,
  table: 0.7606,
  tray: 0.7643,
  feast: 0.807,
  dais: 0.454,
};

// Stations are in actual metres from the south-west corner of each zone's
// bounding box. Only the plan is enlarged; even the offsets within a group
// are furniture-sized. A board can host several independently fitted zones.
function stationFrame({ id, poly }, zones) {
  const xs = poly.map(([x]) => x);
  const zs = poly.map(([, z]) => z);
  const l = Math.min(...xs);
  const s = Math.min(...zs);
  const width = (Math.max(...xs) - l) * MINSTER_INSIDE;
  const depth = (Math.max(...zs) - s) * MINSTER_INSIDE;
  const site = (x, z) => [l + x / MINSTER_INSIDE, s + z / MINSTER_INSIDE];
  const wall = (side, at, inset) => {
    if (side === 'S') return [at, inset, north];
    if (side === 'N') return [at, depth - inset, south];
    if (side === 'W') return [inset, at, east];
    if (side === 'E') return [width - inset, at, west];
    throw new Error(`Unknown Minster wall: ${side}`);
  };
  const wallFace = (side, at) => {
    // A run can change from outside lining to shared partition part way along.
    const [x, z] = wall(side, at, 0);
    const point = site(x, z);
    const shared = zones.some((zone) => zone.id !== id && castleContains(zone.poly, point));
    return shared ? partition / 2 : lining;
  };
  return { site, wall, wallFace, width, depth, poly };
}

function fitter(rooms, source) {
  const kit = minsterFurnishingKit(source);
  const frames = new Map();
  for (const { zones } of MINSTER_FLOORS)
    for (const zone of zones) frames.set(zone.id, stationFrame(zone, zones));

  const place = (id, key, p, angle, height, type) => {
    const { state, transform } = rooms.get(id);
    const point = castlePoint(state, transform(p), state.elevation + height);
    state.map.terrain.placeables.push(
      hearthfoldAuthoredPlacement(state.map, kit[key].modelKey, point, angle, type)
    );
  };
  const put = (id, key, x, z, facing = south, support = 0) => {
    const { x: u, z: v, bottom } = kit[key];
    const c = Math.cos(facing);
    const s = Math.sin(facing);
    const pivot = frames.get(id).site(x - u * c - v * s, z + u * s - v * c);
    place(id, key, pivot, facing, support - bottom, support ? 'path' : 'structure');
  };
  const group = (id, ...items) => {
    for (const item of items) put(id, ...item);
  };
  const row = (id, side, ...stations) => {
    const frame = frames.get(id);
    for (const [at, key, height = 0] of stations) {
      // Floor pieces stand clear of the skirting. Hangings, brackets and
      // the two bent stove flues meet the inside wall face.
      const back = key === 'banner' ? kit[key].z : kit[key].halfDepth;
      const inset = back + (height || key === 'stove' ? frame.wallFace(side, at) : 0.25);
      put(id, key, ...frame.wall(side, at, inset), height);
    }
  };
  const parlor = (id, x, z, chair = 'arm') => {
    put(id, 'tea', x, z);
    put(id, chair, x - 1.35, z, east);
    put(id, chair, x + 1.35, z, west);
  };
  const write = (id, x, z, facing = south, noble = false) => {
    const desk = noble ? 'oak' : 'desk';
    put(id, desk, x, z, facing);
    const u = Math.sin(facing);
    const v = Math.cos(facing);
    put(id, noble ? 'lord' : 'seat', x + u * 0.9, z + v * 0.9, facing - Math.PI);
    put(id, 'quill', x, z, facing, top[desk]);
  };
  const trestle = (id, x, z, candles = false) => {
    put(id, 'table', x, z);
    for (const side of [-1, 1])
      for (const dx of [-0.53, 0.53])
        put(id, 'seat', x + dx, z + side * 0.86, side > 0 ? south : north);
    put(id, candles ? 'candle' : 'books', x, z, south, candles ? top.tray : top.table);
  };
  const serve = (id, table, x, z, left, right, facing = south) => {
    put(id, table, x, z, facing);
    const reach = table === 'show' ? 0.34 : 0.48;
    const u = reach * Math.cos(facing);
    const v = reach * Math.sin(facing);
    put(id, left, x - u, z + v, facing, top[table]);
    put(id, right, x + u, z - v, facing, top[table]);
  };
  const feast = (id, x, z, crosswise = false) => {
    const angle = crosswise ? east : south;
    put(id, 'feast', x, z, angle);
    for (const side of [-1, 1]) {
      for (const seat of [-1.92, -0.64, 0.64, 1.92]) {
        if (crosswise) put(id, 'seat', x + side * 1.02, z + seat, side > 0 ? west : east);
        else put(id, 'seat', x + seat, z + side * 1.02, side > 0 ? south : north);
      }
      const reach = side * 1.28;
      const [u, v] = crosswise ? [0, reach] : [reach, 0];
      put(id, 'candle', x + u, z + v, angle, top.feast);
    }
  };
  const grain = (id, x, z) => {
    put(id, 'grain', x - 0.38, z - 0.31);
    put(id, 'grain', x + 0.33, z - 0.24);
    put(id, 'grain', x - 0.28, z + 0.35);
    put(id, 'grain', x + 0.46, z + 0.32);
  };
  return { frames, place, put, group, row, parlor, write, trestle, serve, feast, grain };
}

function sanctuary({ put, group, row, place }, source) {
  for (const x of [3.25, 8.75])
    for (const z of [5.95, 8.2, 10.45, 14.05, 16.35, 18.65, 20.95, 23.25])
      put('nave', 'pew', x, z, north);
  group(
    'nave',
    ['holy', 6, 30.7],
    ['lectern', 8.75, 26.45],
    ['font', 9.4, 2.7],
    ['light', 3.65, 30.5],
    ['light', 8.35, 30.5],
    ['votive', 1.15, 27.4, east],
    ['votive', 10.85, 27.4, west],
    ['bench', 2.25, 32.1, east],
    ['bench', 9.75, 32.1, west]
  );
  row('bell', 'W', [2.4, 'trunk'], [6.8, 'arms']);
  row('bell4', 'S', [4.8, 'bench']);
  row('bell4', 'E', [1.5, 'tools']);
  // Keep the alarm frame at its original pivot. The vertical connection owns MU6.
  const alarm = source.recipe.upperFloors
    .flatMap((floor) => floor.sourceRecipe)
    .find((part) => part.name === 'HF_Cas_Bell_Alarm_Frame_01');
  const [x, , z] = alarm.position;
  const [, y, , w] = alarm.quaternion;
  place('bell8', 'bell', [x, z], 2 * Math.atan2(y, w), 0, 'structure');
}

function scholars({ put, row, write, parlor, group, frames }) {
  for (const z of [4, 8.4, 13.4, 17.6]) {
    write('script', 2.85, z, east);
    if (z < 17) write('script', 6.1, z, west);
  }
  row(
    'script',
    'W',
    [1.5, 'case'],
    [3, 'case'],
    [9.4, 'case'],
    [11, 'case'],
    [16.25, 'glass'],
    [21, 'case'],
    [22.5, 'case']
  );
  row('script', 'E', [2, 'case'], [7.8, 'case'], [13, 'press']);
  row('script', 'N', [1.5, 'safe'], [3.2, 'glass']);
  put('script', 'table', 3.25, 20.8);
  parlor('rectory', 7.2, 3.2);
  write('rectory', 4.4, 6.9, south, true);
  row('rectory', 'N', [1.5, 'case'], [3, 'case'], [7.6, 'glass'], [10, 'hearth']);
  row('rectory', 'E', [1.6, 'robe']);
  row('rectory', 'S', [2, 'trunk']);

  // Corresponding narrow bays in the library, school and market lofts.
  for (const id of ['sRef', 'sCat', 'tStudy', 'tBooks', 'weights', 'accounts']) {
    // Give the open library leaf and the west bookcases a five-foot approach.
    write(id, 1.65, id === 'tBooks' ? 1.3 : 2, east);
    row(id, 'N', [1.1, 'case'], [2.5, 'case'], [3.95, id === 'weights' ? 'safe' : 'glass']);
    if (id === 'weights' || id === 'accounts') row(id, 'W', [3.9, 'case'], [5.25, 'case']);
    else row(id, 'W', [3.75, 'case']);
    row(id, 'S', [3.55, 'trunk']);
    if (frames.get(id).depth > 10) {
      row(id, 'W', [8.1, 'case'], [9.5, 'case']);
      write(id, id === 'sRef' ? 3 : 2.65, 8.4);
    }
  }
  row('sWalk', 'E', [1.7, 'case'], [7.8, 'bench'], [10, 'case'], [11.5, 'case']);
  row('sWalk', 'S', [1.6, 'trunk']);
  row('rStudy', 'N', [1.1, 'case'], [2.6, 'case'], [4, 'glass']);
  write('rStudy', 2.3, 5.6);
  row('rStudy', 'E', [1.35, 'safe']);
  row('rStudy', 'W', [6.8, 'case']);
  group('rBed', ['double', 3.75, 7.3], ['night', 2.2, 7.9], ['bench', 4.8, 2.9]);
  row('rBed', 'S', [1.6, 'robe'], [4.2, 'trunk']);
  row('rBed', 'E', [7.4, 'wash']);
}

function hospitality({ put, row, trestle, parlor, serve }) {
  for (const x of [3.1, 8.7]) for (const z of [4, 8.9]) trestle('pilgrim', x, z, true);
  parlor('pilgrim', 4.4, 14.15);
  row('pilgrim', 'N', [1.4, 'trunk'], [4.5, 'hearth'], [7, 'wash']);
  row('pilgrim', 'S', [1.8, 'bench'], [10.25, 'boots']);
  row('pilgrim', 'E', [5.85, 'show']);
  row('soup', 'N', [1.8, 'hearth'], [4.9, 'oven'], [7.6, 'jars']);
  row('soup', 'E', [2.4, 'pan'], [4.45, 'sink'], [7.2, 'jars']);
  row('soup', 'S', [1.6, 'cask'], [7.15, 'stock']);
  serve('soup', 'table', 4.45, 7.45, 'board', 'bowls');
  row('pWalk', 'E', [1.65, 'boots'], [6.8, 'wash'], [8.7, 'trunk']);
  row('pWalk', 'S', [1.55, 'bench']);
  for (const id of ['p1', 'p2']) {
    for (const z of [7.35, 1.65]) for (const x of [1.4, 4.15]) put(id, 'single', x, z);
    row(id, 'E', [1.55, 'wash'], [7.38, 'trunk']);
    row(id, 'N', [2.8, 'night']);
    row(id, 'S', [2.8, 'night']);
  }
}

function school({ put, row, trestle, parlor }) {
  for (const z of [3, 5.45, 7.9])
    for (const x of [2.18, 6.82]) {
      put('school', 'table', x, z);
      for (const dx of [-0.55, 0.55]) put('school', 'seat', x + dx, z - 0.85, north);
      put('school', 'books', x - 0.45, z, south, top.table);
    }
  put('school', 'lectern', 2.12, 10.37);
  row('school', 'N', [1.25, 'case'], [5.8, 'glass']);
  row('school', 'S', [1.45, 'trunk']);
  row('landing', 'W', [1.4, 'boots'], [3.75, 'trunk']);
  row('landing', 'N', [2.4, 'bench']);
  trestle('reader', 4.1, 4.65);
  row('reader', 'N', [1.3, 'case'], [2.8, 'case']);
  row('reader', 'W', [5.7, 'case'], [7.2, 'case']);
  row('reader', 'E', [1.6, 'glass'], [3.2, 'case']);
  row('reader', 'S', [6.25, 'press']);
  row('tWalk', 'E', [1.6, 'bench'], [7, 'case']);
  row('alms', 'N', [4.6, 'hearth'], [7.3, 'sink'], [10.5, 'trunk']);
  parlor('alms', 5.5, 2.12, 'seat');
  put('alms', 'single', 10.95, 2.4);
  row('alms', 'S', [3.2, 'trunk']);
  for (const x of [1.45, 4.35, 7.25, 10.15]) put('alms3', 'single', x, 4.36);
  row('alms3', 'S', [4.2, 'wash'], [6.35, 'trunk'], [9.85, 'trunk']);
}

function civic({ put, row, write, feast }) {
  for (const x of [4.6, 13.4])
    for (const z of [3.5, 6.15, 8.8])
      for (const dx of [-0.87, 0.87]) put('court', 'bench', x + dx, z, north);
  for (const x of [5.6, 8, 10.4]) {
    put('court', 'table', x, 13.1);
    put('court', 'lord', x, 14.3);
  }
  put('court', 'lectern', 13.42, 11.5);
  write('court', 15.3, 15);
  row('court', 'W', [2, 'glass'], [6.6, 'banner', 0.65], [11.4, 'case'], [15.78, 'knight']);
  row('court', 'E', [1.75, 'bench'], [6.5, 'bench']);
  row('court', 'N', [3.3, 'safe'], [5, 'glass'], [12.8, 'case']);

  write('clerk', 3.83, 8.24);
  row('clerk', 'E', [1.35, 'case'], [5, 'case'], [10.5, 'glass']);
  row('clerk', 'N', [1.6, 'safe'], [3.6, 'case']);
  row('clerk3', 'N', [1.2, 'glass'], [2.75, 'case'], [4.8, 'safe']);
  write('clerk3', 3.34, 8.43, south, true);
  row('clerk3', 'E', [1.6, 'case'], [3.2, 'case']);
  row('clerk3', 'W', [10.35, 'case']);
  row('cWalk', 'W', [2.25, 'trunk']);
  row('cWalk', 'N', [2, 'bench'], [12.4, 'bench'], [16, 'glass']);
  feast('council', 5.4, 6.6, true);
  put('council', 'lord', 5.4, 3.4, north);
  put('council', 'lord', 5.4, 9.81);
  row('council', 'S', [2, 'case'], [3.5, 'case'], [7.5, 'safe']);
  row('council', 'W', [4.2, 'glass'], [10.5, 'bench']);
  row('council', 'E', [2.25, 'case'], [8.5, 'case'], [10, 'case']);
  row('council', 'N', [1.75, 'knight'], [9.75, 'trunk']);
  for (const z of [3.25, 8.45]) write('dispatch', 2.5, z, east);
  row(
    'dispatch',
    'W',
    [1.25, 'case'],
    [5.35, 'case'],
    [7, 'case'],
    [10.4, 'glass'],
    [12.2, 'case']
  );
  row('dispatch', 'S', [4.9, 'case']);
  row('dispatch', 'E', [6.15, 'press'], [10.6, 'safe']);
}

function guild({ group, row, write, feast }) {
  for (const x of [6.2, 16.75]) feast('guild', x, 7);
  row('guild', 'S', [1.8, 'bench'], [4.8, 'glass'], [9, 'stock'], [12.6, 'till']);
  // Drop the fringe to just above the floor so the lower fastening of each
  // original 2.935 m hanging catches the stone below the joist ends.
  row('guild', 'N', [2.7, 'case'], [9.6, 'hearth'], [14, 'bench'], [20, 'banner', 0.01]);
  row('guild', 'E', [6.7, 'safe'], [9.6, 'glass']);
  write('guild', 10.8, 3.6);

  // The east end of receiving stays open for the descent to cellar B.
  row('receive', 'N', [1.65, 'barrels'], [3.4, 'stock'], [8.65, 'stock']);
  row('receive', 'E', [1.1, 'cask'], [2.57, 'barrels']);
  row('receive', 'S', [2, 'bales'], [4, 'bales'], [7.2, 'beer'], [10, 'stock']);
  group('receive', ['table', 6.8, 4.2], ['freight', 9.65, 4.2], ['stock', 2.5, 6.65]);
  row(
    'gWalk',
    'S',
    [1.8, 'trunk'],
    [5.75, 'bench'],
    [11.5, 'case'],
    [13.15, 'case'],
    [17.8, 'glass']
  );
  feast('masters', 6.75, 4.15);
  row('masters', 'N', [1.6, 'case'], [3.1, 'case'], [8.5, 'banner', 0.06], [11.7, 'safe']);
  row('masters', 'W', [3.2, 'glass']);
  write('gClerk', 3.8, 5.2, south, true);
  write('gClerk', 7.7, 3.1);
  row('gClerk', 'E', [2.3, 'case'], [4.65, 'case'], [6.35, 'glass']);
  row('gClerk', 'N', [2, 'safe'], [6.7, 'case']);
}

function market({ put, row, write, grain, serve }) {
  for (const [z, left, right] of [
    [3.2, 'apples', 'greens'],
    [6.4, 'bread', 'cheese'],
    [11.4, 'fish', 'greens'],
    [14.6, 'jug', 'bowls'],
  ]) {
    serve('market', 'show', 2.3, z, left, right, east);
    put('market', 'stock', 0.8, z, east);
  }
  row('market', 'E', [1.5, 'bales'], [3.4, 'stock']);
  put('market', 'till', 4.6, 11.88, east);
  row('market', 'N', [1.25, 'barrels'], [3.55, 'bales']);
  row('mWalk', 'E', [1.5, 'case'], [6.65, 'bench'], [16.95, 'safe']);
  row('mWalk', 'S', [2, 'trunk']);

  row('count', 'E', [1.45, 'safe'], [4.6, 'case'], [9.8, 'glass']);
  put('count', 'till', 2.75, 6.5);
  write('count', 2.3, 9.45);
  row('count', 'N', [1.6, 'case'], [3.2, 'case']);
  row('count', 'W', [6.35, 'trunk']);
  write('count3', 1.32, 6.3, east);
  row('count3', 'E', [2.2, 'case']);
  row('count3', 'N', [1.45, 'glass']);
  row('count3', 'W', [9.75, 'case']);
  row('count3', 'S', [3.3, 'safe']);
  row('cash6', 'W', [1.55, 'case'], [4.25, 'case'], [6.1, 'safe']);
  row('keeper', 'S', [1.35, 'single'], [3.85, 'trunk']);
  row('keeper', 'E', [3.32, 'robe']);

  row('bake', 'N', [1.7, 'oven'], [4.5, 'oven'], [7.8, 'jars']);
  row('bake', 'W', [3.3, 'sink'], [6.9, 'jars'], [9.35, 'pan']);
  row('bake', 'E', [1.65, 'stock'], [6.9, 'pan'], [11.6, 'jars']);
  row('bake', 'S', [1.55, 'barrels']);
  serve('bake', 'table', 4.5, 5, 'board', 'bread');
  serve('bake', 'table', 4.5, 9, 'bowls', 'jug');
  grain('bake', 7.05, 8.45);
  for (const z of [2.5, 6.1, 10.2, 14.9, 18.2]) {
    put('store', 'stock', 1.3, z);
    put('store', 'barrels', 2.82, z);
    put('store', z < 9 ? 'bales' : 'cask', 7.1, z);
  }
  row('store', 'N', [1.7, 'beer'], [5.7, 'till']);
  row('store', 'E', [4.2, 'jars'], [12.2, 'jars'], [16.65, 'jars']);
  row('store', 'W', [4.32, 'stock'], [8.24, 'stock'], [12.2, 'bales'], [16.6, 'bales']);
}

function greatHall({ frames, put, group, row, parlor, feast, place, serve }) {
  // The incoming procession faces south. Both the steps and the seat open north.
  put('hall', 'dais', 9, 2.3, north);
  put('hall', 'throne', 9, 1.92, north, top.dais);
  for (const x of [4.86, 13.14])
    for (const z of [7.72, 12.35]) {
      feast('hall', x, z);
      // The iron ring includes its full chain. Its pivot is the top link, on
      // the underside of the transverse tie, not the bottom of the candles.
      place('hall', 'ring', frames.get('hall').site(x, z), north, 7.6, 'path');
    }
  row('hall', 'W', [3, 'fire']);
  parlor('hall', 4.65, 3.25);
  group(
    'hall',
    ['light', 6.7, 1.8],
    ['light', 11.3, 1.8],
    ['bench', 14, 3.25, north],
    ['knight', 16.2, 1.8, north]
  );
  serve('hall', 'show', 2.8, 16.53, 'board', 'bowls');
  serve('hall', 'show', 15.35, 16.53, 'jug', 'mugs');
  row('hall', 'S', [4.6, 'banner', 1.53], [13.35, 'banner', 1.53]);
  row('hall', 'N', [6.55, 'light'], [11.45, 'light']);
}

function manor({ put, row, parlor, trestle, group, grain, serve }) {
  // Plate up on the west side of the Hall, clear back through the buttery.
  row('hot', 'W', [2.55, 'oven'], [6.45, 'hearth'], [9.6, 'stove']);
  row('hot', 'S', [4, 'sink'], [6.9, 'jars'], [10.5, 'barrels']);
  row('hot', 'E', [3.3, 'show'], [6.9, 'jars']);
  row('hot', 'N', [2.65, 'jars'], [5.1, 'show']);
  serve('hot', 'table', 5.85, 4, 'roast', 'board');
  serve('hot', 'table', 5.85, 8.18, 'bowls', 'jug');
  row('return', 'W', [1.28, 'cask'], [3.7, 'sink']);
  row('return', 'N', [3.2, 'jars'], [9.2, 'show']);
  row('return', 'S', [3.6, 'beer']);
  parlor('solar', 2.68, 4.43);
  row('solar', 'S', [1.65, 'glass'], [4.15, 'trunk']);
  row('solar', 'N', [7.95, 'case']);
  for (const x of [4.84, 6.94]) trestle('dine', x, 3.06, true);
  row('dine', 'W', [1.45, 'show'], [4.85, 'glass']);
  row('dine', 'E', [3.45, 'hearth']);
  row('dine', 'N', [2.1, 'jars'], [9.85, 'bench']);
  row('dress', 'S', [1.48, 'robe'], [3.45, 'trunk'], [5.6, 'wash']);
  row('dress', 'W', [3.28, 'trunk']);
  group(
    'lord',
    ['royal', 1.92, 4.93, east],
    ['night', 1.16, 3.16],
    ['night', 1.16, 6.73],
    ['arm', 6.15, 4.55],
    ['trunk', 1.42, 1.14]
  );
  row('lord', 'E', [1.4, 'robe'], [6.6, 'trunk']);
  row('lord', 'S', [5.77, 'wash']);
  group('child', ['single', 1.25, 6.12], ['night', 2.65, 6.45]);
  row('child', 'E', [1.64, 'trunk']);
  row('child', 'W', [3.1, 'wash']);

  // Provision and laundry range across the garden, above cellar C.
  row('bulk', 'N', [1.74, 'oven'], [4.5, 'oven'], [7.5, 'jars']);
  row('bulk', 'W', [1.6, 'barrels'], [5.55, 'stove'], [9.6, 'sink'], [12.65, 'jars']);
  row('bulk', 'E', [1.55, 'stock'], [13.5, 'hearth']);
  serve('bulk', 'table', 4.4, 6.75, 'greens', 'fish');
  serve('bulk', 'table', 4.24, 11.75, 'bread', 'board');
  grain('bulk', 2.24, 3.6);
  row('laundry', 'N', [1.6, 'sink'], [3.7, 'sink'], [6.7, 'hearth'], [10.4, 'trunk']);
  row('laundry', 'E', [1.6, 'water'], [4.5, 'trunk']);
  row('laundry', 'S', [2.1, 'trunk'], [9.3, 'bales']);
  put('laundry', 'table', 6.44, 5.03);
}

function mews({ group, row, write, trestle, parlor }) {
  parlor('guest', 5, 5.3);
  write('guest', 9.1, 4.65, south, true);
  row('guest', 'N', [2.4, 'hearth'], [6.45, 'bench'], [11.2, 'glass'], [16.2, 'robe']);
  row('guest', 'S', [2.4, 'boots'], [6.3, 'trunk'], [9.8, 'trunk']);
  row('guest', 'E', [5.83, 'wash']);
  trestle('staff', 4.25, 4.75);
  row('staff', 'S', [1.42, 'boots'], [4.44, 'trunk'], [7.3, 'robe']);
  row('staff', 'N', [1.55, 'wash']);
  row('staff', 'E', [4, 'trunk']);
  for (const h of [3, 6]) {
    const gallery = `inn${h}`;
    row(
      gallery,
      'S',
      [1.55, h === 3 ? 'bench' : 'trunk'],
      [5.4, 'wash'],
      [8.75, h === 3 ? 'sofa' : 'trunk'],
      [10.7, 'trunk']
    );
    row(gallery, 'W', [2.55, 'boots']);
    for (const id of [`west${h}`, `east${h}`]) {
      const suite = id === 'west3';
      group(
        id,
        [suite ? 'poster' : 'single', 1.86, 3.48],
        ['night', 3.58, 4.15],
        [suite ? 'arm' : 'single', 6.45, 3.55]
      );
      row(id, 'S', [1.2, 'wash'], [7.65, 'trunk']);
      row(id, 'E', [3.55, 'robe']);
    }
  }
  group('loom', ['loom', 1.62, 6.55], ['loom', 4.48, 9.32, east], ['wheel', 1.35, 11.45, east]);
  row('loom', 'N', [1.16, 'bales'], [3.8, 'tailor']);
  row('loom', 'E', [5.8, 'bales'], [12.25, 'bales']);
  row('loom', 'W', [8.78, 'trunk']);
  row('patterns', 'N', [1.2, 'bales'], [4.85, 'trunk']);
  row('patterns', 'E', [6.01, 'wheel']);
  row('patterns', 'W', [6.12, 'tailor']);
  group('weaver', ['double', 1.84, 4.87], ['night', 3.4, 5.48]);
  row('weaver', 'E', [1.42, 'trunk'], [4.75, 'wash']);
  row('weaver', 'S', [1.05, 'trunk']);
}

function workshops({ put, row, group, grain, write }) {
  for (const id of ['grain', 'grain3']) {
    for (const z of [2.7, 6.3, 10.1, 13.8, 17.4]) grain(id, 1.82, z);
    for (const z of [2.8, 6.45, 9.14, 14.47]) grain(id, 7.04, z);
    row(id, 'N', [1.7, 'barrels'], [4.1, 'stock']);
    row(id, 'W', [4.54, 'stock'], [8.15, 'stock'], [12.1, 'freight'], [15.5, 'stock']);
    row(id, 'E', [4.54, 'cask']);
    put(id, 'show', 4.16, 18.85);
  }
  row('forge', 'N', [2.3, 'forge'], [5.12, 'forge'], [8.5, 'work']);
  row('forge', 'W', [2.2, 'stock'], [5.55, 'carpenter'], [9.3, 'grind'], [13.45, 'trough']);
  row('forge', 'E', [2.25, 'arms'], [5.76, 'tools'], [15, 'trough']);
  row('forge', 'S', [2.5, 'nails'], [4.5, 'short']);
  group(
    'forge',
    ['anvil', 3.25, 13.4],
    ['anvil', 6.57, 13.4],
    ['work', 4.63, 6.1],
    ['nails', 3.14, 6.15],
    ['grind', 8.7, 9.24]
  );
  row('arms', 'N', [1.3, 'arms'], [3.25, 'work']);
  row('arms', 'S', [1.7, 'armour'], [7, 'stock']);
  row('arms', 'E', [3.3, 'arms'], [5.2, 'armour']);
  put('arms', 'till', 4.66, 6.65);
  row('arms3', 'S', [1.34, 'armour'], [3.45, 'armour'], [6.85, 'safe']);
  row('arms3', 'W', [3.5, 'arms'], [5.2, 'arms'], [8.17, 'work'], [10.67, 'boots']);
  put('arms3', 'table', 4.46, 5.25);

  row('cart', 'W', [2, 'saw'], [5.1, 'tools'], [10.55, 'carpenter'], [15.3, 'work']);
  row('cart', 'N', [2.85, 'stock'], [4.9, 'nails']);
  row('cart', 'E', [2.2, 'stock'], [7.78, 'saw']);
  group(
    'cart',
    ['lathe', 4.42, 12.88],
    ['saw', 4.45, 5.21],
    ['saw', 4.45, 8.18],
    ['carpenter', 8.48, 10.13, east]
  );
  row('parts', 'S', [1.75, 'nails'], [5.25, 'stock']);
  row('parts', 'N', [2.55, 'carpenter'], [6.1, 'stock'], [8.45, 'barrels'], [10.98, 'stock']);
  row('parts', 'E', [3, 'tools'], [5.52, 'work']);
  put('parts', 'saw', 6.42, 4.2);
  write('cart3', 4.2, 4.85, south, true);
  row('cart3', 'S', [1.45, 'case'], [4.6, 'trunk'], [8.2, 'stock']);
  row('cart3', 'W', [3.3, 'tools'], [8, 'work'], [13.6, 'carpenter']);
  row('cart3', 'E', [5.4, 'stock'], [8.95, 'saw'], [12.85, 'stock']);
  put('cart3', 'table', 5.8, 10.1);
}

function garrison({ put, row, trestle }) {
  for (const x of [2.48, 6.5]) trestle('guard', x, 6.78);
  put('guard', 'map', 3.72, 12.77);
  row('guard', 'N', [1.85, 'hearth'], [4.67, 'safe']);
  row('guard', 'S', [1.56, 'boots'], [7.44, 'arms']);
  row('guard', 'W', [3.14, 'armour'], [9.66, 'arms'], [11.42, 'arms']);
  row('guard', 'E', [3.17, 'arms'], [10.95, 'bench']);
  for (const z of [2.08, 5.72, 9.52]) {
    put('guard3', 'bunk', 1.56, z, east);
    put('guard3', 'bunk', 7.44, z, west);
  }
  row('guard3', 'S', [4.56, 'boots']);
  row('wash', 'N', [1.26, 'wash'], [2.82, 'wash'], [4.32, 'trunk']);
  for (const z of [3.8, 7.63, 11.36]) row('guard3', 'W', [z, 'trunk']);
}

function watches({ put, row, group, frames }) {
  const stores = {
    hub: ['boots', 'arms', 'bench'],
    hub8: ['trunk', 'arms', 'stock'],
    hub12: ['map', 'case', 'trunk'],
    hub16: ['bench', 'arms', 'light'],
    house: ['boots', 'arms', 'safe'],
    house4: ['bench', 'arms', 'trunk'],
    house8: ['bench', 'wash', 'boots'],
    house12: ['map', 'light', 'safe'],
    watch: ['boots', 'arms', 'bench'],
    watch4: ['trunk', 'arms', 'safe'],
    watch8: ['bench', 'arms', 'light'],
  };
  for (const [id, [a, b, c]] of Object.entries(stores)) {
    // Use the drum radius, not half the depth of the clipped footprint.
    const radius = frames.get(id).width / 2;
    put(id, a, radius, radius - 2.95, north);
    put(id, b, radius - 2.33, radius + 2.21, east);
    put(id, c, radius + 2.41, radius + 1.94, west);
  }
  // All four wall walks cross this floor.
  group(
    'hub4',
    ['desk', 1.91, 1.91],
    ['safe', 6.67, 6.67],
    ['case', 1.87, 6.65, east],
    ['stool', 6.54, 2.02]
  );
  for (const id of ['civic', 'civic4', 'civic8', 'civic12']) {
    row(id, 'W', [1.65, 'arms'], [5.81, id === 'civic8' ? 'case' : 'trunk']);
    row(id, 'N', [3.65, id === 'civic8' ? 'safe' : 'bench']);
    row(id, 'E', [1.15, 'boots']);
  }
}

// Mount on the actual NE/SW chords, clear of the straight doorway, lookout
// slits and (at the hub) the four cardinal exits. A radial mount would float.
function watchLights({ frames, place }, id) {
  const { poly } = frames.get(id);
  for (const sign of [-1, 1]) {
    const corner = poly.reduce((a, b) => (sign * (a[0] + a[1] - b[0] - b[1]) > 0 ? a : b));
    const next = poly[(poly.indexOf(corner) + 1) % poly.length];
    const dx = next[0] - corner[0];
    const dz = next[1] - corner[1];
    const inset = lining / (MINSTER_INSIDE * Math.hypot(dx, dz));
    const p = [corner[0] + dx / 2 - dz * inset, corner[1] + dz / 2 + dx * inset];
    place(id, 'lantern', p, Math.atan2(-dz, dx), 2.2, 'path');
  }
}

function lighting(fit) {
  const sconce = (id, side, ...points) =>
    fit.row(id, side, ...points.map((at) => [at, 'sconce', 2.25]));
  const lantern = (id, side, ...points) =>
    fit.row(id, side, ...points.map((at) => [at, 'lantern', 2.2]));

  // Clear the narthex well, the cross aisle and the high and low glazing.
  for (const side of ['W', 'E']) sconce('nave', side, 6.7, 15.2, 24.8, 29.15);
  for (const id of ['bell', 'bell4', 'bell8']) lantern(id, 'E', 2.2, 6.2);
  sconce('script', 'W', 4.5, 8.1, 14.1, 18.5);
  sconce('script', 'E', 4, 8.8, 14.4);
  sconce('rectory', 'W', 6.9);
  sconce('rectory', 'S', 9.6);
  sconce('pilgrim', 'W', 13.5);
  sconce('pilgrim', 'E', 6.8);
  lantern('soup', 'W', 8.6);
  lantern('soup', 'E', 3.8);
  sconce('school', 'W', 3, 7.4);
  sconce('school', 'E', 6);
  lantern('landing', 'W', 2.6);
  sconce('reader', 'W', 3.65);
  sconce('reader', 'E', 6.95);
  sconce('alms', 'S', 5.4);
  sconce('alms', 'E', 2.6);
  lantern('sWalk', 'E', 4.45);
  lantern('sWalk', 'W', 11.75, 19.2);
  for (const id of ['sRef', 'sCat']) sconce(id, 'E', 2, 8.4);
  sconce('rStudy', 'W', 5.35);
  sconce('rBed', 'W', 7.4);
  sconce('rBed', 'E', 2.25);
  lantern('pWalk', 'E', 2.75, 12.1);
  lantern('pWalk', 'W', 8.6);
  for (const id of ['p1', 'p2']) for (const side of ['S', 'N']) sconce(id, side, 2.8);
  lantern('tWalk', 'E', 4.1, 10.35, 14.7);
  for (const id of ['tStudy', 'tBooks', 'weights', 'accounts']) {
    sconce(id, 'S', 1.7);
    sconce(id, 'E', 6.5);
  }
  sconce('alms3', 'N', 2.9, 8.7);

  sconce('court', 'W', 3.2, 10.7, 13.8);
  sconce('court', 'E', 2.75, 8.25, 14.7);
  sconce('court', 'N', 6.6, 11.35);
  for (const id of ['clerk', 'clerk3']) {
    sconce(id, 'E', 3.7);
    sconce(id, 'W', 8.3);
  }
  for (const id of ['civic', 'civic4', 'civic8', 'civic12']) {
    lantern(id, 'N', 1.7);
    lantern(id, 'E', 5.85);
  }
  sconce('guild', 'S', 6.25, 12);
  sconce('guild', 'N', 5.7, 16.75);
  lantern('receive', 'S', 3.3);
  lantern('receive', 'N', 9.25);
  lantern('market', 'W', 4.8, 11, 15);
  lantern('market', 'E', 2.75);
  lantern('mWalk', 'E', 3.45, 15.7);
  lantern('mWalk', 'W', 8.35);
  for (const id of ['count', 'count3']) sconce(id, 'W', 5.25);
  sconce('count', 'E', 8.3);
  sconce('count3', 'E', 3.2);
  lantern('cash6', 'W', 2.85);
  sconce('keeper', 'W', 2.5);
  lantern('bake', 'W', 8);
  lantern('bake', 'E', 3.1, 10.2);
  lantern('store', 'W', 4.28, 12.3, 17.6);
  lantern('store', 'E', 6.6, 14.4);
  sconce('cWalk', 'S', 3.1, 10.7);
  sconce('cWalk', 'N', 13.7);
  sconce('council', 'E', 4.75);
  sconce('council', 'W', 9.45);
  sconce('dispatch', 'E', 2.5, 8.9);
  sconce('gWalk', 'S', 3.6, 16.75);
  sconce('gWalk', 'N', 11.6, 21.2);
  sconce('masters', 'S', 3.5, 10.85);
  sconce('gClerk', 'W', 4.9);
  sconce('gClerk', 'S', 7.7);

  // Closed lanterns by the work surfaces; brass sconces in the private rooms.
  lantern('hot', 'S', 4.1);
  lantern('hot', 'W', 9.68);
  lantern('hot', 'E', 4.7);
  lantern('return', 'N', 2.1, 9.25);
  sconce('solar', 'N', 2.67, 9.5);
  sconce('dine', 'N', 5.95);
  lantern('bulk', 'W', 3.6, 10.9);
  lantern('bulk', 'E', 2.65, 15.8);
  lantern('laundry', 'S', 9.54);
  lantern('laundry', 'N', 3.6);
  sconce('guest', 'S', 2.54, 8.2);
  sconce('guest', 'N', 6.4, 13.5);
  lantern('staff', 'S', 5.1);
  lantern('staff', 'E', 5.45);
  lantern('loom', 'E', 2.45, 6.7);
  lantern('loom', 'W', 10.4);
  sconce('dress', 'S', 4.5);
  sconce('lord', 'W', 3.16, 6.73);
  sconce('child', 'W', 3.1);
  for (const h of [3, 6]) {
    lantern(`inn${h}`, 'S', 3.8, 9.85);
    lantern(`inn${h}`, 'N', 15.45);
    for (const id of [`west${h}`, `east${h}`]) {
      sconce(id, 'S', 5.47);
      sconce(id, 'N', 3.55);
    }
  }
  lantern('patterns', 'W', 6.12);
  sconce('weaver', 'N', 3.4);

  for (const id of ['grain', 'grain3']) {
    lantern(id, 'W', 4.75, 11.75, 18.12);
    lantern(id, 'E', 7.35);
  }
  lantern('forge', 'W', 5.55, 13.45);
  lantern('forge', 'E', 6.1, 14.85);
  lantern('arms', 'W', 2.6, 8.16);
  lantern('arms3', 'W', 8.17);
  lantern('arms3', 'E', 3.6);
  lantern('cart', 'W', 3.75, 12.85);
  lantern('cart', 'E', 9.25);
  lantern('cart', 'S', 4.45);
  lantern('cart3', 'W', 4.85, 13.6);
  lantern('cart3', 'E', 8.95);
  lantern('parts', 'S', 6.4);
  lantern('parts', 'N', 9);
  lantern('guard', 'W', 7.7, 14.45);
  lantern('guard', 'E', 6.75, 11.92);
  lantern('guard3', 'W', 3.8, 7.63);
  lantern('wash', 'N', 2.82);
  for (const { zones } of MINSTER_FLOORS)
    for (const { id, host } of zones)
      if (host === 'house' || host === 'watch' || host === 'hub') watchLights(fit, id);
}

export function furnishMinster({ rooms }, source) {
  const fit = fitter(rooms, source);
  sanctuary(fit, source);
  scholars(fit);
  hospitality(fit);
  school(fit);
  civic(fit);
  guild(fit);
  market(fit);
  greatHall(fit);
  manor(fit);
  mews(fit);
  workshops(fit);
  garrison(fit);
  watches(fit);
  lighting(fit);
}
