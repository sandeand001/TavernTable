import { SPIRE_HALL_ROWS, SPIRE_INSIDE } from '../config/assets/HearthfoldSpirePlan.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { dressWatchRoom } from './HearthfoldAlderFurnishings.js';
import { dressCasements } from './HearthfoldBaileyFurnishings.js';
import { castlePoint } from './HearthfoldCastleAssembly.js';

// Original, pivot-to-centre X/Z and (for wall fittings) half depth, in native metres.
const fittings = {
  pier: ['castles-cas-pillar-marble-01-611a2065'],
  bench: ['townhouse-settle', 0, -0.0028, 0.2878],
  lamp: ['castles-int-candelabra-standing-01-b9bf2430', 0.0027],
  boots: ['interiors-boot-rack', -0.0606, 0.1341, 0.2948],
  credence: ['decor-offering-table', 0, 0.011, 0.361],
  books: ['cottage-bookshelf', -0.0168, 0.0125, 0.2225],
  wardrobe: ['townhouse-wardrobe', 0, 0.0275, 0.3475],
  counter: ['hospitality-bar-counter-straight-2m-01', 0, 0.0659, 0.426],
  desk: ['interiors-noble-desk', 0, 0.01],
  quill: ['interiors-desk-set', 0.0284, -0.0029],
  seat: ['hospitality-chair-cushioned-01', -0.0009, -0.0293],
  coats: ['commerce-coat-rack-01', -0.0213, 0.0495, 0.3568],
  chest: ['inn-blanket-chest', 0, 0.0112, 0.3162],
  feast: ['civic-table-feast-long-01'],
  places: ['civic-feast-set-01', 0.02, 0.0119],
  chair: ['cottage-chair', 0, -0.0643],
  candles: ['castles-fur-candelabra-brass-01-99a052bf'],
  dais: ['castles-cas-dais-throne-01-d4a3b8f0', 0, 0.316],
  throne: ['castles-cas-throne-royal-01-d2339931', 0, 0.0686],
  standard: ['civic-candlestick-floor-tall-01', 0, -0.0713],
  fireplace: ['civic-fireplace-grand-01', 0, 0.739, 0.799],
  wing: ['castles-fur-armchair-wingback-01-ea6488f6', 0, -0.0333, 0.4598],
  low: ['castles-fur-table-coffee-01-4b02221a', -0.0005, -0.0007],
  sofa: ['decor-cottage-sofa', 0.0025, 0.0069],
  parlour: ['castles-int-table-round-parlour-01-03c7eb11', 0.004, 0.0035],
  glass: ['commerce-cabinet-glazed-01', 0.0005, 0.115, 0.3481],
  pew: ['civic-pew-long-01', 0, -0.0423],
  altar: ['chapel-altar', 0, 0.01],
  lectern: ['civic-lectern-book-01'],
  font: ['civic-font-holy-water-01'],
  votive: ['chapel-votive-rack', 0, -0.01, 0.3655],
  canopy: ['castles-cas-bed-royal-canopy-01-3c21464d', 0, -0.0125],
  coffer: ['interiors-noble-chest', 0, 0.0004, 0.3007],
  tapestry: ['castles-cas-tapestry-heraldic-01-14815b9b', 0, 0.0714, 0.0735],
  side: ['commerce-table-side-01', -0.0015, -0.0004, 0.26],
  brass: ['castles-fur-candle-holder-brass-01-1a663e5c', 0.0011],
  hearth: ['interiors-noble-fireplace', 0.0638, 0.49, 0.49],
  basin: ['interiors-wash-stand', -0.0516, 0, 0.2333],
  sink: ['healer-stone-basin', 0, 0.0045, 0.2845],
  round: ['log-home-round-table', 0.0014, 0.0025],
  backbar: ['hospitality-back-bar-shelf-unit-01', -0.0001, 0.0621, 0.315],
  trestle: ['village-shop-counter', 0.0019, -0.0001],
  board: ['decor-bread-board', 0, -0.0096],
  double: ['townhouse-double-bed', 0.0007],
  stand: ['commerce-book-stand-open-01'],
  bunk: ['inn-bunk-bed', 0.0033],
  basket: ['hospitality-basket-laundry-01', 0, 0.0013],
  jars: ['interiors-larder-shelf', -0.0004, -0.211, 0.2285],
  barrel: ['village-shop-barrel', -0.0339, -0.0301, 0.3347],
  pot: ['interiors-cooking-hearth', 0.0054, 0.6719, 0.6719],
  oven: ['castles-int-wall-oven-bread-2m-01-82d7fa9f', 1, -0.602, 0.4821],
  boardTable: ['hospitality-table-trestle-breadboard-01', 0.0001, 0.0008],
  kegs: ['hospitality-keg-rack-three-01', 0.0022, 0.0982, 0.4618],
  inlay: ['crafts-table-noble-inlaid-01'],
  bread: ['bakery-bread', -0.0029],
  cask: ['castles-int-cask-standing-large-01-9fe7dc52', -0.0015, 0.0579, 0.5558],
  grain: ['crafts-barrel-open-grain-01', 0, 0.0472, 0.3533],
  water: ['crafts-barrel-water-03', -0.016, 0.0022, 0.3979],
  broom: ['hospitality-broom-rack-01', -0.0011, -0.0686, 0.2186],
  crate: ['defences-crate-stable-01', 0, 0, 0.391],
  line: ['weaver-clothesline', -0.0354, -0.076],
  linen: ['services-cloth-roll-linen-01', 0.0043, -0.0208],
  rolls: ['interiors-wall-scroll-rack', 0, 0.236, 0.246],
  stool: ['commerce-stool-round-01', 0, -0.0218],
  writing: ['townhouse-writing-desk', -0.0015, 0.0005],
  lord: ['civic-chair-lord-01', 0, 0.019],
  map: ['castles-cas-war-table-map-01-8e4472e3', 0, 0.0121],
  sconce: ['hospitality-sconce-wall-brass-01'],
  crest: ['civic-heraldic-crest-wall-01'],
  chandelier: ['civic-chandelier-iron-ring-01'],
  runner: ['castles-cas-carpet-royal-runner-01-38637d82'],
};

const north = 0,
  east = Math.PI / 2,
  south = Math.PI,
  west = -east;
const shift = (m) => m / SPIRE_INSIDE;
const surface = {
  desk: 0.783,
  writing: 0.772,
  trestle: 0.761,
  inlay: 0.78,
  boardTable: 0.769,
  feast: 0.807,
  side: 0.644,
  dais: 0.454,
};

function fitter(rooms) {
  const add = (id, name, x, z, facing = south, y = 0) => {
    const { state, transform } = rooms.get(id);
    const [asset, u = 0, v = 0] = fittings[name];
    // The oven has a corner origin and opens on local -Z, unlike the fireplaces.
    const yaw = name === 'oven' ? facing + Math.PI : facing;
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    const [a, b] = transform([x, z]);
    const at = castlePoint(state, [a - u * c - v * s, b + u * s - v * c], state.elevation + y);
    const detail = y > 0 || name === 'runner';
    state.map.terrain.placeables.push(
      hearthfoldAuthoredPlacement(
        state.map,
        `hearthfold-${asset}`,
        at,
        yaw,
        detail ? 'path' : 'structure'
      )
    );
  };
  const row = (id, ...items) => {
    for (const item of items) add(id, ...item);
  };
  const wall = (id, side, name, ...stations) => {
    const { points } = rooms.get(id).room;
    const across = side === west || side === east;
    const axis = across ? 0 : 1;
    const edge = (side === north || side === east ? Math.max : Math.min)(
      ...points.map((p) => p[axis])
    );
    const gap = name === 'tapestry' ? 0.14 : 0.21;
    const pos = shift(
      edge + (side === north || side === east ? -1 : 1) * (fittings[name][3] + gap)
    );
    const y = name === 'tapestry' ? 0.44 : 0;
    for (const t of stations) add(id, name, across ? pos : t, across ? t : pos, side + Math.PI, y);
  };
  const laid = (id, table, stock, x, z, angle = south) => {
    add(id, table, x, z, angle);
    add(id, stock, x, z, angle, surface[table]);
  };
  const desk = (id, x, z, facing = south) => {
    laid(id, 'desk', 'quill', x, z, facing);
    add(id, 'seat', x, z + Math.cos(facing) * 0.59, facing + Math.PI);
  };
  const supper = (id, x, z) => {
    laid(id, 'trestle', 'board', x, z, east);
    for (const s of [-1, 1]) {
      for (const b of [-0.33, 0.33]) add(id, 'chair', x + s * 0.6, z + b, s > 0 ? west : east);
      add(id, 'chair', x, z + s * 0.97, s > 0 ? south : north);
    }
  };
  return { add, row, wall, desk, laid, supper };
}

function reception({ add, row, wall, desk }) {
  for (const s of [-1, 1]) {
    for (const z of [2.62, 5.75, 8.8]) {
      add('receive', 'pier', s * 2, z);
      if (z < 8) add('landing', 'pier', s * 2, z);
    }
    row(
      'receive',
      ['bench', s * 4.18, 5.5, north],
      ['lamp', s * 5.45, 1.1],
      ['boots', s * 4.96, 0.42, north]
    );
    wall('landing', s > 0 ? east : west, 'bench', 1.32, 6.3);
    row('landing', ['lamp', s * 2.4, 9.46], ['credence', s * 2.33, 0.5, north]);
  }
  wall('receive', west, 'books', 7.6, 8.54);
  wall('receive', north, 'wardrobe', -4.45);
  wall('receive', north, 'counter', 3.95);
  desk('receive', -3.87, 7.4, north);
  wall('sw0', west, 'wardrobe', 3.5);
  wall('sw0', north, 'bench', -8.35);
  wall('sw0', south, 'wardrobe', -8.4);
  row('sw0', ['coats', -9.93, 2.29], ['coats', -9.9, 5.04], ['boots', -7.1, 1.85]);
  row('se0', ['chest', 10.3, 3.6, east], ['coats', 9.1, 1.58]);
  add('se1', 'lamp', 8.3, 1.55);
}

function ceremony({ add, row, wall }) {
  const hall = (...item) => add('hall', ...item);
  for (const x of [-2.9, 2.9])
    for (const z of SPIRE_HALL_ROWS) {
      hall('feast', x, z);
      for (const side of [-1, 1]) {
        hall('places', x + side * 0.8, z, side > 0 ? north : south, surface.feast);
        for (const seat of [-1.74, -0.58, 0.58, 1.74])
          hall('chair', x + shift(seat), z + side * 0.68, side > 0 ? south : north);
      }
      hall('candles', x, z, south, surface.feast);
      hall('chandelier', x, z, north, 6.16);
    }
  hall('dais', 0, 20.55);
  hall('throne', 0, 20.75, south, surface.dais);
  hall('crest', 0, 22 - shift(0.13), south, 3.6);
  for (const s of [-1, 1]) {
    for (const z of [14.77 - shift(3.09), 14.77 + shift(3.09)])
      hall('runner', shift(s * 0.7), z, south, 0.002);
    hall('standard', s * 1.72, 21.25);
    hall('tapestry', s * 1.83, 22 - shift(0.132), south, 1.53);
    hall('tapestry', s * 3.68, 10 + shift(0.132), north, 2.1);
    wall('hall', s < 0 ? west : east, 'credence', 20.6);
  }
  wall('hall', east, 'fireplace', 11.88);
  wall('hall', west, 'glass', 11.34, 12.24);
  row(
    'hall',
    ['wing', 2.7, 11.1, east],
    ['wing', 2.7, 12.24, east],
    ['low', 3.62, 11.7, east],
    ['bench', -3.35, 10.58, north],
    ['sofa', -3.35, 12.22],
    ['parlour', -3.35, 11.36]
  );
  for (const z of [9.29, 10.31, 11.33])
    for (const x of [-11.77, -8.23]) add('chapel', 'pew', x, z, north);
  row(
    'chapel',
    ['altar', -10, 13.23, south],
    ['lectern', -11.84, 12.59, north],
    ['standard', -11.36, 13.47],
    ['standard', -8.64, 13.47],
    ['font', -10.27, 6.88]
  );
  wall('chapel', east, 'votive', 11.1);
  wall('chapel', east, 'credence', 12.8);
  row(
    'sw1',
    ['wardrobe', -8.35, 1.66, north],
    ['credence', -6.66, 3.3, west],
    ['chest', -9.8, 2.33, east]
  );
}

function household({ add, row, wall, desk, laid, supper }) {
  row(
    'bed',
    ['canopy', 8.4, 7.15, north],
    ['coffer', 8.4, 8.45],
    ['runner', 8.4, 10.75, north, 0.002]
  );
  for (const side of [-1, 1]) {
    wall('bed', south, 'tapestry', 8.4 + side * 1.42);
    laid('bed', 'side', 'brass', 8.4 + side * 1.16, 7.05);
  }
  desk('bed', 11.17, 7.52, north);
  for (const room of ['bed', 'salon']) wall(room, west, 'hearth', 11.88);
  wall('bed', south, 'books', 10.93);
  wall('bed', north, 'wardrobe', 12.7);
  wall('bed', east, 'books', 10.22, 11.03);
  row(
    'bed',
    ['wing', 7.26, 10.54, north],
    ['wing', 7.26, 13.11],
    ['side', 7.29, 11.14],
    ['sofa', 12.28, 11.87],
    ['low', 12.23, 10.92]
  );
  wall('ante', west, 'chest', 17.4);
  wall('ante', west, 'books', 18.95, 19.8);
  wall('ante', west, 'bench', 15.42);
  wall('robe', south, 'wardrobe', 11.18, 12.35);
  wall('robe', north, 'basin', 11.15);
  wall('robe', west, 'chest', 17.32);
  wall('study', south, 'books', 10.9, 11.75, 12.6);
  wall('study', north, 'books', 10.69);
  wall('study', north, 'wing', 13.1);
  desk('study', 12.53, 19.26, north);
  wall('ne0', east, 'chest', 24.3);
  add('ne1', 'lamp', 8.4, 26.47);
  wall('linen', south, 'wardrobe', 7.04, 8.36);
  wall('linen', east, 'wardrobe', 15.59);
  wall('linen', west, 'chest', 15.75, 16.7);
  wall('lower', west, 'bench', 19.52);
  wall('private', west, 'glass', 19.85);
  wall('garden', north, 'bench', 10.93);
  wall('garden', west, 'coats', 17.39);
  wall('garden', east, 'basin', 15.51);
  wall('garden', south, 'sink', 11.9);
  wall('garden', west, 'chest', 15.48);
  row('garden', ['sofa', 11.75, 16.45, north], ['wing', 12.4, 19.5]);
  wall('salon', north, 'books', 6.99, 7.9, 8.81, 9.72, 10.63);
  wall('salon', south, 'wardrobe', 9.38);
  wall('salon', south, 'glass', 10.47);
  row(
    'salon',
    ['sofa', 9.4, 11.79, west],
    ['wing', 8.14, 10.58, north],
    ['wing', 8.14, 12.95],
    ['low', 8.38, 11.82, east],
    ['round', 11.8, 10.16],
    ['seat', 11.04, 10.16, east],
    ['seat', 12.56, 10.16, west],
    ['seat', 11.8, 10.93],
    ['seat', 11.8, 9.39, north]
  );
  desk('salon', 7.69, 6.75, north);
  wall('china', south, 'backbar', 8.08);
  wall('china', north, 'counter', 7.93);
  supper('dine', 12.34, 18.63);
  for (const side of [west, east]) wall('dine', side, 'glass', 15.13);
  wall('dine', north, 'side', 10.83, 13.07);
  for (const s of [-1, 1]) {
    const id = s < 0 ? 'guestW' : 'guestE';
    row(id, ['double', 1.37 * s, 0.93, north], ['chest', 1.37 * s, 2.1], ['wing', 0.66 * s, 3.54]);
    wall(id, s < 0 ? west : east, 'wardrobe', 2.49);
    wall(id, s < 0 ? west : east, 'basin', 3.55);
  }
  row(
    'guest',
    ['sofa', -0.56, 9.32],
    ['wing', -1.89, 8.4, east],
    ['wing', 0.78, 8.4, west],
    ['low', -0.56, 8.38],
    ['bench', 4.48, 9.54],
    ['basin', 5, shift(0.21 + 0.2333), north]
  );
  desk('guest', -4.09, 9.42);
  for (const x of [-0.53, 0.5]) add('guest', 'books', x, 6 + shift(0.21 + 0.2225), north);
  row(
    'sw2',
    ['books', -8.51, 1.56, north],
    ['books', -9.41, 1.92, north],
    ['books', -8.38, 5.55],
    ['books', -9.33, 5.31],
    ['books', -7.48, 5.19],
    ['wing', -9.34, 4.49],
    ['stand', -8.52, 4.35]
  );
}

function service({ add, row, wall, laid, supper }) {
  for (const x of [-13.34, -11.45]) row('staff', ['bunk', x, 11], ['chest', x, 9.87]);
  row('staff', ['bunk', -10.1, 6.99, north], ['chest', -10.1, 8.1]);
  wall('staff', south, 'wardrobe', -13.22);
  wall('staff', west, 'coats', 7.37);
  wall('staffLobby', north, 'chest', -7.55);
  add('staffLobby', 'basket', -8.54, 9.64);
  wall('wash', south, 'sink', -7.28);
  wall('wash', east, 'basin', 7.45);
  supper('mess', -3.62, 13.55);
  wall('mess', north, 'jars', -3.7);
  wall('mess', north, 'barrel', -5.46);
  wall('mess', south, 'sink', -3.56);
  wall('dock', south, 'jars', -12.1, -10.99, -9.88, -8.77, -7.66);
  wall('cook', west, 'pot', 20.02);
  wall('cook', west, 'oven', 18.27);
  wall('cook', east, 'barrel', 20.42);
  wall('cook', north, 'jars', -6.75);
  wall('cook', north, 'sink', -11.74);
  laid('cook', 'boardTable', 'board', -11.05, 17.15, east);
  wall('serve', north, 'counter', -12.29);
  wall('serve', west, 'jars', 17.94);
  wall('serve', south, 'kegs', -12.32);
  wall('serve', west, 'counter', 15.33);
  wall('serve', south, 'jars', -6.86);
  wall('serve', east, 'jars', 19.06);
  laid('serve', 'inlay', 'bread', -11.25, 17.18, east);
  wall('casks', south, 'kegs', -3.17);
  wall('casks', south, 'jars', -4.82);
  wall('casks', east, 'jars', 17.35);
  wall('casks', north, 'cask', -5.44, -4.58, -3.74);
  wall('casks', east, 'grain', 21.38);
  laid('casks', 'boardTable', 'board', -3.55, 18.47, east);
  wall('sluice', south, 'sink', -5.18, -4.16);
  wall('sluice', south, 'water', -3.16);
  wall('sluice', east, 'broom', 24.67);
  wall('sluice', east, 'jars', 23.61);
  wall('clear', east, 'counter', 23.32);
  wall('clear', east, 'sink', 25);
  wall('clear', north, 'crate', -5.4);
  wall('nw2', east, 'chest', 24.33);
  add('nw2', 'line', -8.4, 22.76);
  laid('nw2', 'trestle', 'linen', -8.4, 26.53);
  add('nw2', 'basket', -6.97, 25.94);
}

function business({ add, row, wall, desk, laid }) {
  wall('ready', south, 'counter', 8.83);
  wall('ready', south, 'books', 10.02, 10.92);
  wall('ready', south, 'boots', 12.05);
  wall('ready', north, 'bench', 8.06);
  wall('ready', north, 'basin', 13);
  desk('ready', 11.84, 7.93, north);
  for (const x of [6.98, 8.82, 11.18, 13.02]) row('bunks', ['bunk', x, 13.1], ['chest', x, 12.13]);
  wall('bunks', south, 'wardrobe', 7.08, 12.38);
  wall('bunks', south, 'bench', 8.4);
  wall('bunks', south, 'basin', 11.45);
  desk('clerk', 4.17, 12.95);
  wall('clerk', south, 'books', 2.82, 3.67, 4.52, 5.37);
  wall('clerk', east, 'rolls', 13, 14);
  wall('clerk', north, 'books', 5.18, 4.31);
  wall('clerk', north, 'coffer', 2.91);
  wall('issue', south, 'wardrobe', 2.86, 4, 5.13);
  wall('issue', west, 'wardrobe', 18.08, 19.19, 20.26);
  wall('issue', east, 'chest', 17.9, 18.78, 19.66);
  for (const z of [14.25, 18.1]) for (const x of [-1.32, 1.32]) add('pass', 'pier', x, z);
  for (const s of [east, west]) wall('pass', s, 'bench', 15.71);
  for (const id of ['post', 'guard']) {
    wall(id, west, 'bench', 24.08);
    wall(id, north, 'rolls', 1.94);
  }
  desk('post', 2.27, 24.04);
  wall('guard', south, 'counter', 1.54);
  wall('guard', north, 'coats', -1.39);
  row(
    'c0',
    ['chest', -1.96, 29.35, east],
    ['rolls', 1.56, 27.01, north],
    ['stool', 1.21, 29.7, north]
  );
  laid('c0', 'writing', 'quill', 1.21, 30.31);
  row(
    'audience',
    ['lord', -0.85, 30.47],
    ['seat', -1.58, 29.36, north],
    ['seat', -0.16, 29.36, north],
    ['side', -1.39, 29.97]
  );
  row(
    'treasury',
    ['coffer', -0.92, 30.39],
    ['coffer', 0, 30.54],
    ['coffer', 0.92, 30.39],
    ['wardrobe', -1.84, 29.42, east]
  );
  row('maps', ['map', -1.26, 29.61], ['rolls', 1.01, 30.42]);
  row(
    'c4',
    ['rolls', -1, 30.38],
    ['chest', 0.99, 30.38],
    ['stool', 1.16, 27.26],
    ['stand', -1.33, 26.72, north]
  );
  laid('c4', 'writing', 'quill', 1.16, 26.66, north);
}

function lights({ add }) {
  for (const [room, x, z, inward] of [
    ['wash', -9, 8.34, east],
    ['staffLobby', -6.7, 12, south],
    ['dock', -10.29, 14, south],
    ['dock', -7.6, 14, south],
    ['mess', -2, 14.08, west],
    ['casks', -6, 20.47, east],
    ['pass', -2, 13.28, east],
    ['pass', -2, 16.78, east],
    ['pass', 2, 19.94, west],
    ['clerk', 2, 14.61, east],
    ['issue', 6, 17.16, west],
    ['issue', 6, 20.92, west],
    ['linen', 10, 17.04, west],
    ['lower', 6, 20.85, east],
    ['china', 9.19, 18, south],
    ['private', 7.75, 18, north],
    ['guest', -4, 2.69, west],
    ['guest', 4, 2.69, east],
    ['guest', -2.4, 10, south],
    ['guest', 2.4, 10, south],
    ['robe', 14, 14.83, west],
    ['ante', 6, 16.52, east],
    ['ante', 6, 21.07, east],
    ['sw0', -7.59, 6, south],
    ['se0', 8.4, 6, south],
    ['nw1', -11.12, 24.4, east],
    ['ne0', 8.4, 27.12, south],
    ['c1', -1.25, 26, north],
    ['c2', 0, 26, north],
    ['treasury', -0.55, 31, south],
    ['c3', 0, 26, north],
  ])
    add(
      room,
      'sconce',
      x + shift(0.132 * Math.sin(inward)),
      z + shift(0.132 * Math.cos(inward)),
      inward,
      2.3
    );
}

export function furnishSpire({ scene, rooms, outside }) {
  const place = fitter(rooms);
  reception(place);
  ceremony(place);
  household(place);
  service(place);
  business(place);
  lights(place);
  dressCasements(rooms, outside.openings, outside);
  for (const map of scene.maps)
    if (map.locationId === outside.map.locationId && /:spire:turret-.+-0$/.test(map.id))
      dressWatchRoom(map, scene.connections);
}
