import {
  getHearthfoldAsset,
  HEARTHFOLD_INTERIOR_WINDOW,
  HEARTHFOLD_WINDOW_GLAZING,
  HEARTHFOLD_CHAPEL_KIT,
  HEARTHFOLD_CHAPEL_WINDOW_ARCH,
} from '../config/assets/HearthfoldAssets.js';
import { BAILEY_INSIDE } from '../config/assets/HearthfoldBaileyAssets.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { castlePoint, scaleCastlePlacement } from './HearthfoldCastleAssembly.js';
import { dressWatchRoom } from './HearthfoldAlderFurnishings.js';

const east = Math.PI / 2,
  west = -east,
  south = Math.PI;
const chair = 'cottage-chair';
const lamp = 'hospitality-lantern-wall-bracket-01';
const sconce = 'hospitality-sconce-wall-brass-01';
const bench = 'outdoor-plank-bench';
const desk = 'interiors-noble-desk';
const writing = 'interiors-desk-set';
const crest = 'civic-heraldic-crest-wall-01';
const tapestry = 'castles-cas-tapestry-heraldic-01-14815b9b';
const trunk = 'inn-blanket-chest';
const sideTable = 'commerce-table-side-01';
const candles = 'castles-fur-candelabra-brass-01-99a052bf';
const table = 'hospitality-table-trestle-breadboard-01';
const dining = 'crafts-table-noble-inlaid-01';
const scrolls = 'interiors-wall-scroll-rack';
const linen = 'services-cloth-roll-linen-01';
const cupboard = 'townhouse-wardrobe';
const barrel = 'commerce-barrel-standing-01';
const bookcase = 'cottage-bookshelf';
const books = 'hospitality-books-stack-mixed-01';
const armchair = 'castles-fur-armchair-wingback-01-ea6488f6';
const wash = 'services-washstand-tripod-01';
const chest = 'camp-campaign-chest';
const stores = 'hospitality-shelves-tall-goods-01';
const keg = 'hospitality-keg-rack-three-01';
const crate = 'village-shop-crate';
const bucket = 'commerce-bucket-wood-01';
const rug = 'cottage-woven-rug';
const runner = 'castles-cas-carpet-royal-runner-01-38637d82';
const standard = 'services-armor-stand-dressed-01';
const shift = (m) => m / BAILEY_INSIDE;

// Sheet coordinates locate each group. Offsets within a group, mounting heights
// and surface heights stay in original model metres, never enlarged with the room.
function fitter({ state, transform }) {
  return (asset, x, z, angle = 0, height = 0, detail = false) => {
    const key = `hearthfold-${asset}`;
    if (!getHearthfoldAsset(key)?.groundPivot)
      throw new Error(`Missing native Bailey fixture: ${key}`);
    const point = castlePoint(state, transform([x, z]), state.elevation + height);
    const part = hearthfoldAuthoredPlacement(
      state.map,
      key,
      point,
      angle,
      detail ? 'path' : 'structure'
    );
    state.map.terrain.placeables.push(part);
    return part;
  };
}

// ── Ceremony and provision ─────────────────────────────────────

function hall(place) {
  const add = place('hall');
  for (const z of [10.2, 12.8, 15.4]) {
    for (const x of [-5.1, 1.1]) {
      add('civic-table-feast-long-01', x, z);
      for (const s of [-1, 1]) {
        add('civic-feast-set-01', x + shift(s * 1.35), z, s > 0 ? south : 0, 0.807, true);
        for (const dx of [-1.8, -0.6, 0.6, 1.8])
          add(chair, x + shift(dx), z + shift(s * 1.02), s > 0 ? south : 0, -0.001);
      }
      add(candles, x, z, 0, 0.807, true);
      for (const sign of [-1, 1])
        add('hospitality-mug-ale-wood-01', x + shift(sign * 2.33), z, 0, 0.807, true);
    }
    add('civic-chandelier-iron-ring-01', -2, z, 0, 6.16, true);
  }
  const threshold = 8 * BAILEY_INSIDE + 0.38;
  const daisFoot = 18.4 * BAILEY_INSIDE - 2.02;
  const length = (daisFoot - threshold) / 3;
  for (let i = 0; i < 3; i++) {
    const piece = add(runner, -2, shift(threshold + (i + 0.5) * length), 0, 0.004, true);
    scaleCastlePlacement(piece, length / 6.18);
  }
  add('castles-cas-dais-throne-01-d4a3b8f0', -2, 18.4, south);
  add('castles-cas-throne-royal-01-d2339931', -2, 18.53, south, 0.452, true);
  add(crest, -2, 20 - shift(0.134), south, 3.94, true);
  for (const s of [-1, 1]) {
    const x = -2 + s * 1.55;
    add(tapestry, x, 20 - shift(0.138), south, 1.73, true);
    add('civic-candlestick-floor-tall-01', x, 18.22, south);
    const mount = -2 + s * (6 - shift(0.14));
    for (const z of [11.5, 14.1]) {
      add('civic-tapestry-hunt-01', mount, z, -s * east, 2.08, true);
      for (const off of [-1.01, 1.01]) add(sconce, mount, z + off, -s * east, 2.55, true);
    }
    add(tapestry, mount, 9.07, -s * east, 3.3, true);
    add(tapestry, -2 + s * 4, 8 + shift(0.138), 0, 1.94, true);
    add(sconce, -2 + s * 1.18, 8 + shift(0.135), 0, 2.27, true);
  }
}

function provisions(place) {
  const receive = place('receiving');
  receive('commerce-crate-delivery-unpacked-01', -12.62, 9.23, west);
  receive('mill-grain-sack', -12.43, 10.11);
  receive(crate, -12.48, 8.43);
  receive('hospitality-broom-rack-01', -12.36, 11.25, west);
  receive('decor-spice-sacks', -15.5, 10.83);
  receive(barrel, -15.48, 11.36);
  receive('interiors-boot-rack', -15.54, 8.37);
  const cook = place('kitchen');
  cook('interiors-cooking-hearth', -16 + shift(0.14), 13.12, east);
  cook('bakery-oven', -15.33, 14.86, east);
  cook('decor-flour-sack', -14.12, 15.55, south);
  cook('bakery-grain', -14.61, 15.55, south);
  for (const x of [-12.47, -11.33]) {
    cook(table, x, 14.22);
    cook('decor-bread-board', x + 0.045, 14.22, 0, 0.78, true);
  }
  cook('commerce-basket-veg-02', -12.81, 14.22, 0, 0.78, true);
  cook('services-kettle-copper-01', -11, 14.22, 0, 0.78, true);
  cook('interiors-hanging-pot-rack', -11.33, 14.22, 0, 3.57, true);
  cook('interiors-crockery-dresser', -11.86, 12.38);
  cook('crafts-recipe-board-wall-01', -15.28, 12 + shift(0.14), 0, 1.28, true);
  cook(table, -10.19, 14.22);
  cook('hospitality-roast-platter-01', -10.43, 14.22, 0, 0.78, true);
  cook('commerce-fish-tray-01', -9.97, 14.22, 0, 0.78, true);
  cook(stores, -8.33, 13.32, west);
  cook(stores, -8.33, 14.95, west);
  for (const x of [-13.04, -12.02, -11, -9.98, -8.96])
    cook('interiors-larder-shelf', x, 15.65, south);
  const serve = place('pantry');
  for (const z of [9.85, 11.07]) serve(keg, -11.57, z, east);
  for (const x of [-11.16, -8.84]) {
    serve('village-shop-counter', x, 8.37);
    serve('bakery-bread', x, 8.37, 0, 0.77, true);
    serve('commerce-jug-stoneware-01', x + 0.39, 8.37, 0, 0.77, true);
  }
  serve('interiors-crockery-dresser', -8.84, 11.61, south);
  serve(table, -10, 9.54);
  serve('hospitality-roast-platter-01', -10.26, 9.54, 0, 0.78, true);
  serve('commerce-basket-veg-02', -9.77, 9.54, 0, 0.78, true);
  const supply = place('supply');
  for (const x of [-12.25, -10.6, -9.02]) supply(keg, x, 8.44);
  for (const x of [-11.5, -10.65, -9.8, -8.95]) supply(crate, x, 11.47, south);
  for (const z of [8.6, 9.45, 10.3, 11.15]) supply(barrel, -15.48, z, east);
  const bulk = place('bulk');
  for (const x of [-7.22, -5.82, -4.42, -2.98]) bulk(keg, x, 15.48, south);
  for (const x of [-7.28, -6.49, -5.7, -4.91, -4.12, -3.33, -2.54]) {
    bulk('mill-grain-sack', x, 8.48);
    bulk('crafts-barrel-open-grain-01', x, 9.06);
  }
  for (const z of [10.52, 11.55, 12.58, 13.61])
    bulk('castles-int-cask-standing-large-01-9fe7dc52', -2.61, z, west);
}

// ── Business and residence ─────────────────────────────────────

function offices(place) {
  const passage = place('east-passage');
  for (const z of [9.42, 12.18, 14.78])
    passage('interiors-wall-tapestry', 4 + shift(0.14), z, east, 0.74, true);
  for (const z of [10, 14]) passage(bench, 4.39, z, east);
  passage('commerce-coat-rack-01', 4.44, 8.65, east);
  const clerks = place('clerks');
  for (const x of [8.45, 11.1]) {
    clerks(desk, x, 8.72, south);
    clerks(writing, x, 8.72, south, 0.784, true);
    clerks(chair, x, 9.28, south);
    clerks(bookcase, x, 11.72, south);
    clerks(scrolls, x - 0.84, 12 - shift(0.14), south, 0.86);
  }
  clerks('commerce-apothecary-cabinet-drawers-01', 11.61, 11.09, west);
  const council = place('council');
  for (const s of [-1, 1]) {
    council(dining, 9.62 + shift(s * 0.765), 14);
    council(candles, 9.62 + shift(s * 1.19), 14, 0, 0.783, true);
    for (const x of [8.94, 9.62, 10.3])
      council('hospitality-chair-cushioned-01', x, 14 + s * 0.73, s > 0 ? south : 0);
    council(tapestry, 12 - shift(0.138), 14 + s * 1.28, west, 0.42, true);
  }
  council('services-map-open-treasure-01', 9.62, 14, 0, 0.783, true);
  council(crest, 9.52, 12 + shift(0.14), 0, 1.78, true);
  const records = place('charters');
  for (const z of [16.77, 17.66, 18.55, 19.44]) {
    records(scrolls, 8 + shift(0.14), z, east, 0.66);
    records(bookcase, 11.72, z, west);
  }
  records('commerce-cabinet-glazed-01', 9.23, 19.58, south);
  records('commerce-apothecary-cabinet-drawers-01', 10.32, 19.55, south);
  records('interiors-noble-chest', 8.91, 16.48);
  records(desk, 10, 18.24);
  records(writing, 10, 18.24, 0, 0.784, true);
  records('crafts-stool-noble-cushion-01', 10, 17.78);
}

function household(place) {
  const gallery = place('linen-gallery');
  for (const z of [10.35, 14.14]) {
    gallery(cupboard, 4.53, z, east);
    gallery(trunk, 4.51, z + 1.45, east);
    gallery(linen, 4.51, z + 1.45, east, 0.67, true);
  }
  gallery('interiors-wall-tapestry', 4.14, 18.4, east, 0.6, true);
  const lord = place('lord');
  lord('castles-cas-bed-royal-canopy-01-3c21464d', 10.04, 11.56, south);
  lord('interiors-noble-chest', 10.04, 10.54, south);
  lord(rug, 10.04, 9.87, 0, 0.01, true);
  for (const s of [-1, 1]) {
    lord(sideTable, 10.04 + s * 1.04, 11.92, south);
    lord(candles, 10.04 + s * 1.04, 11.92, south, 0.644, true);
    lord(tapestry, 10.04 + s * 1.21, 12.45 - shift(0.14), south, 0.48, true);
  }
  lord(cupboard, 6.83, 11.44, east);
  lord(cupboard, 8.03, 12.08, south);
  lord(wash, 11.58, 8.91, west);
  lord('commerce-coat-rack-01', 11.57, 9.42);
  lord(desk, 7.75, 8.41, south);
  lord(writing, 7.75, 8.41, south, 0.784, true);
  lord('crafts-stool-noble-cushion-01', 7.75, 8.87);
  lord(armchair, 8.02, 11.06, east);
  lord(sideTable, 8.02, 10.58);
  lord(books, 8.02, 10.58, 0, 0.644, true);
  const solar = place('solar');
  solar('interiors-noble-fireplace', 12 - shift(0.14), 15.25, west, 0.004);
  solar('castles-fur-table-coffee-01-4b02221a', 9.92, 14);
  solar('hospitality-teapot-set-tray-01', 9.92, 14, 0, 0.431, true);
  for (const s of [-1, 1]) solar(armchair, 9.92, 14 + s * 0.97, s > 0 ? south : 0);
  solar(rug, 9.92, 14, east, 0.006, true);
  for (const x of [7.32, 8.11, 8.9]) solar(bookcase, x, 15.71, south);
  solar(desk, 8.27, 12.9, south);
  solar(writing, 8.27, 12.9, south, 0.784, true);
  solar('civic-chair-lord-01', 8.27, 13.51, south);
  solar('civic-lectern-book-01', 7.23, 12.93);
  const guest = place('guest');
  guest('townhouse-double-bed', 11.28, 18.17, west);
  guest(trunk, 10.43, 18.17, west);
  guest(cupboard, 8.88, 19.62, south);
  guest(wash, 11.55, 16.52, west);
  guest(bench, 9.6, 16.32);
  guest(rug, 9.65, 18.17, 0, 0.012, true);
  guest('interiors-wall-tapestry', 9.52, 16 + shift(0.14), 0, 0.94, true);
}

// ── Custody and stores ─────────────────────────────────────────

function custody(place) {
  const post = place('post');
  for (const x of [-15.39, -14.44, -13.49]) post(cupboard, x, 19.62, south);
  post('camp-folding-table', -13.52, 16.8);
  post('camp-officer-chair', -13.52, 16.31);
  post('hospitality-scroll-bundle-tied-01', -13.52, 16.8, 0, 0.76, true);
  post('hospitality-key-rack-rooms-01', -14.55, 16 + shift(0.14), 0, 1.36, true);
  post(chest, -15.52, 16.69, east);
  post(bench, -11.98, 16.37);
  post('hospitality-notice-board-posters-01', -11.98, 16 + shift(0.14), 0, 1.03, true);
  post(standard, -10.77, 16.61);
  post(standard, -10.02, 16.61);
  const guard = place('guard-passage');
  guard(bench, -3.06, 19.65, south);
  guard(chest, -4.22, 19.59, south);
  guard('hospitality-key-rack-rooms-01', -2.81, 20 - shift(0.14), south, 1.53, true);
  guard('camp-folding-table', -10.06, 20, east);
  guard('hospitality-scroll-bundle-tied-01', -10.06, 20, east, 0.763, true);
  guard('camp-officer-chair', -10.54, 20, east);
  guard(chest, -8.85, 22.32, south);
  guard(bench, -7.5, 22.38, south);
  const treasury = place('treasury');
  for (const x of [-1.12, 0.22, 1.56, 2.9]) {
    treasury('castles-dun-chest-iron-02-0aa8c58d', x, 8.65);
    treasury('castles-dun-chest-ornate-03-a111df35', x + 0.62, 8.6);
  }
  treasury('commerce-cabinet-glazed-01', 3.57, 10.02, west);
  treasury('commerce-apothecary-cabinet-drawers-01', 3.57, 10.96, west);
  treasury('civic-lectern-book-01', 1.87, 11.51, south);
  treasury(desk, 0.83, 10.04);
  treasury(writing, 0.83, 10.04, 0, 0.784, true);
  treasury(chair, 0.83, 9.5);
  const gaoler = place('intake');
  gaoler(desk, -5.35, 16.43, south);
  gaoler(writing, -5.35, 16.43, south, 0.784, true);
  gaoler(chair, -5.35, 16.9, south);
  gaoler('hospitality-key-rack-rooms-01', -6.3, 16 + shift(0.14), 0, 1.56, true);
  gaoler(bench, -10.37, 20, east);
  gaoler(chest, -10.12, 18.79, east);
  gaoler('hospitality-chest-travel-trunk-01', -8.78, 22.35, south);
  gaoler('hospitality-chest-travel-trunk-01', -8.02, 22.48, south);
  gaoler(cupboard, -4.55, 19.68, south);
  const effects = place('effects');
  for (const x of [1.57, 2.51, 3.45]) effects(chest, x, 19.58, south);
  for (const z of [16.82, 17.85]) effects(wash, 3.56, z, west);
  effects('crafts-barrel-water-03', 3.52, 18.73);
  effects('hospitality-basket-laundry-01', 2.61, 16.54);
  const cell = (id, x, z, s = 1) => {
    const add = place(id);
    add('castles-dun-prison-bed-01-79ef3cc3', x + s * 0.88, z + 0.6);
    add(wash, x + s * 1.56, z + 3.45, -s * east);
    add(bucket, x + s * 1.56, z + 2.89);
  };
  cell('holding-a', 2, 12);
  cell('holding-b', 2, 16);
  for (const [x, s, side] of [
    [-6, -1, 'West'],
    [2, 1, 'East'],
  ])
    for (const [z, letter] of [
      [8, 'A'],
      [12, 'B'],
    ])
      cell(`cell-${side}-${letter}`, x, z, s);
}

// ── Working ranges and the two open bays ───────────────────────

function barracks(place) {
  const ready = place('ready');
  for (const z of [-3.32, -2.44, -1.56]) ready(cupboard, -32.62, z, east);
  ready('interiors-boot-rack', -31.62, -3.57);
  ready(standard, -27.54, -2.97, west);
  ready(standard, -27.54, -1.94, west);
  ready('camp-folding-table', -28.49, -1.47, south);
  ready('hospitality-scroll-bundle-tied-01', -28.55, -1.47, south, 0.761, true);
  ready('camp-officer-chair', -28.46, -1.93, south);
  ready(bench, -31.64, -1.35, south);
  ready('hospitality-coat-pegs-cloaks-01', -31.64, -1 - shift(0.14), south, 0.68, true);
  const bunks = place('bunks');
  for (let i = 0; i < 6; i++) {
    const z = 3.5 + shift((i - 2.5) * 2.68);
    for (const s of [-1, 1]) bunks('inn-bunk-bed', -30 + s * (3 - shift(1.225)), z, -s * east);
  }
  for (const s of [-1, 1]) {
    bunks(bench, -30 + s * 0.96, 7.69, south);
    bunks(chest, -30 + s * 0.96, -0.55);
    // The other two gaps between beds are the window bays.
    for (const gap of [-2, 0, 1])
      bunks(lamp, -30 + s * (3 - shift(0.14)), 3.5 + shift(gap * 2.68), -s * east, 2.23, true);
  }
}

function workshop(add) {
  // Carts enter along x=29; the cross aisle at z=-6 serves the issue door.
  const stack = 'commerce-crate-stack-four-01';
  const unpacked = 'commerce-crate-delivery-unpacked-01';
  const shelves = 'village-shop-shelves';
  add('commerce-hand-cart-push-01', 27.38, -8.02, east);
  add('hospitality-notice-board-posters-01', 27.35, -9 + shift(0.14), 0, 1.23, true);
  for (const z of [-8.46, -7.93, -7.4]) add(barrel, 26.46, z);
  add(crate, 28, -8.52);
  for (const x of [30.16, 31.13]) add(stack, x, -8.57);
  add('cooper-barrels', 30.24, -7.84);
  add(unpacked, 30.2, -7);
  for (const z of [-7.75, -7.08, -4.87, -4.2, -3.53]) add(shelves, 31.69, z, west);
  add(stack, 30.21, -4.8);
  add(unpacked, 30.22, -4.2);
  add(crate, 30.03, -3.59);
  add(barrel, 30.61, -3.59);
  add('tailor-cloth-crate', 30.12, -2.58);
  add('commerce-rug-rolled-green-02', 30.15, -1.91, west);
  add('carpenter-lumber-stack', 31.52, -2.08, west);

  add('commerce-counter-store-till-01', 27.44, -4.78, south);
  add('commerce-stool-round-01', 27.46, -4.12);
  for (const z of [-3.98, -3.3, -2.62]) add(shelves, 26.32, z, east);
  add(table, 27.46, -2.92);
  add('merchant-scales', 27.21, -2.92, 0, 0.78, true);
  add('hospitality-scroll-bundle-tied-01', 27.78, -2.92, 0, 0.78, true);
  for (const x of [26.93, 27.86]) add(stack, x, -1.63, south);

  for (const z of [0.12, 1.49]) {
    add('crafts-workbench-slab-smith-01', 26.39, z, east);
    add('carpenter-tool-rack', 26 + shift(0.14), z, east, 1.12, true);
    add('crafts-stool-log-smith-01', 27.04, z);
  }
  add('crafts-anvil-iron-01', 27.85, 0.79, east);
  add('crafts-barrel-open-nails-01', 27.85, 1.34);
  add('crafts-tool-chest-open-01', 26.44, 2.57, east);
  add('cooper-barrels', 26.44, 3.62, east);
  for (const z of [1.34, 2.94]) {
    add('carpenter-workbench', 31.59, z, west);
    add('carpenter-tool-rack', 32 - shift(0.14), z, west, 1.14, true);
  }
  add(table, 30.25, 0.18, east);
  add(writing, 30.25, 0.18, east, 0.78, true);
  add('crafts-tool-chest-open-01', 30.35, 2.29, west);
  add('crafts-barrel-open-nails-01', 30.39, 2.92);
  for (const x of [27.41, 30.53]) {
    add(bench, x, 4.66, south);
    add('hospitality-coat-pegs-cloaks-01', x, 5 - shift(0.14), south, 0.69, true);
    add(chest, x, 3.81);
  }
  for (const z of [-7.82, -3.61, 0.91, 4.18]) {
    add(lamp, 26 + shift(0.14), z, east, 2.25, true);
    add(lamp, 32 - shift(0.14), z, west, 2.25, true);
  }
}

function armoury(add) {
  for (const z of [5.76, 6.91, 8.06]) add(standard, 26.53, z, east);
  for (const x of [28.83, 29.86, 30.89]) add(cupboard, x, 8.59, south);
  for (const x of [27.61, 30.39]) {
    add('services-rack-helmets-wall-01', x, 5 + shift(0.14), 0, 1.47, true);
    add(chest, x, 5.38);
    add(bench, x, 7.07, east);
  }
  for (const z of [7.12, 7.97]) {
    add('services-rack-helmets-wall-01', 32 - shift(0.14), z, west, 1.47, true);
    add(chest, 31.65, z, west);
  }
}

function lodging(place) {
  const common = place('staff-entry');
  common('interiors-boot-rack', 27.87, 13.32);
  common('hospitality-coat-pegs-cloaks-01', 27.87, 13 + shift(0.14), 0, 0.87, true);
  common('hospitality-broom-rack-01', 26.36, 13.96, east);
  common('tailor-cloth-crate', 26.91, 13.42);
  common(table, 27.32, 14.89);
  for (const s of [-1, 1]) {
    for (const x of [27.04, 27.6]) {
      common(chair, x, 14.89 + s * shift(0.79), s > 0 ? south : 0, -0.001);
      common('hospitality-mug-ale-wood-01', x, 14.89 + s * shift(0.25), 0, 0.78, true);
    }
  }
  common('decor-bread-board', 27.32, 14.89, 0, 0.78, true);
  common('commerce-jug-stoneware-01', 27.75, 14.89, 0, 0.78, true);
  common(table, 27.39, 16.61, south);
  common(linen, 27.25, 16.61, 0, 0.78, true);
  common(linen, 27.66, 16.61, south, 0.78, true);
  common('hospitality-basket-laundry-01', 26.44, 16.58);
  common(bucket, 26.4, 16.02);
  common('interiors-wash-line', 28.04, 17 - shift(0.14), south, 2.02, true);

  for (const x of [30.63, 31.49]) {
    common(wash, x, 13.42);
    common('commerce-mirror-wall-arched-01', x, 13 + shift(0.16), 0, 1.11, true);
  }
  common('crafts-barrel-water-03', 31.58, 16.49);
  common(bucket, 31.55, 15.94);
  common(bench, 30.66, 16.68, south);
  common('hospitality-basket-laundry-01', 29.94, 16.55);
  common(rug, 29, 15, east, 0.015, true);
  for (const x of [26.87, 31.12]) common(lamp, x, 13 + shift(0.14), 0, 2.25, true);
  common(lamp, 30.66, 17 - shift(0.14), south, 2.25, true);

  const staff = place('staff');
  for (const s of [-1, 1]) {
    for (const z of [17.71, 20.31]) staff('cottage-bed', 29 + s * 2.27, z, -s * east);
    staff(trunk, 29 + s * 1.39, 20.31, -s * east);
    staff('hospitality-nightstand-cupboard-01', 29 + s * 1.47, 17.71, -s * east);
    staff('hospitality-coat-pegs-cloaks-01', 29 + s * 1.19, 21 - shift(0.14), south, 0.69, true);
    staff('interiors-boot-rack', 29 + s * 0.8, 20.68, south);
  }
  staff(rug, 29, 19, 0, 0.015, true);
}

function yard(add) {
  for (const x of [-20, -16]) add('defences-stall-manger-fit-01', x, -21.89, 0, 0.012);
  add('defences-tack-rack-wall-01', -21.86, -20.73, east, 0.012);
  add('barn-hay-bale', -14.79, -21.21, west, 0.012);
  add('defences-trough-stone-base-01', -13.44, -19.64, east);
  add('defences-barrel-stable-01', -13.45, -21.46);
  add(table, 12.32, -21.11, 0, 0.012);
  add('merchant-scales', 12.19, -21.11, 0, 0.794, true);
  add(table, 17.71, -21.11, 0, 0.012);
  add(writing, 17.71, -21.11, 0, 0.794, true);
  add('commerce-crate-plank-01', 15.92, -21.15, 0, 0.012);
  add('hospitality-notice-board-posters-01', 14.97, -21.9, 0, 1.25, true);
  for (const x of [-18, 12.3, 17.7]) add(lamp, x, -21.91, 0, 2.35, true);
  add('camp-folding-table', -5.93, 6.09, south, 0.012);
  add('hospitality-scroll-bundle-tied-01', -6.19, 6.09, south, 0.774, true);
  add('camp-officer-chair', -5.95, 6.87, south, 0.012);
  add(standard, -6.98, 6.02, south, 0.012);
  for (const x of [-3.94, -0.06])
    add('castles-cas-statue-knight-01-f47f6469', x, 5.87, south, 0.012);
}

// ── Wall-mounted lighting ──────────────────────────────────────

function lights(rooms) {
  for (const { room, state } of rooms.values()) {
    const id = room.id;
    if (['hall', 'bunks', 'delivery', 'staff-entry'].includes(id)) continue;
    const regal = [
      'council',
      'lord',
      'guest',
      'solar',
      'east-passage',
      'linen-gallery',
      'household-stair',
    ].includes(id);
    const mount = fitter({ state, transform: (n) => n });
    if (id === 'lord') {
      mount(sconce, 7.75 * BAILEY_INSIDE, 8 * BAILEY_INSIDE + 0.14, 0, 2.29, true);
      mount(sconce, 12 * BAILEY_INSIDE - 0.14, 11.22 * BAILEY_INSIDE, west, 2.29, true);
      continue;
    }
    if (id.startsWith('watch')) {
      mount(lamp, -6.43, 21.38, -2.3, 1.89, true);
      continue;
    }
    const edges = room.points
      .map(([x, z], i) => {
        const [a, b] = room.points[(i + 1) % room.points.length];
        const length = Math.hypot(a - x, b - z);
        return { x, z, length, dx: (a - x) / length, dz: (b - z) / length };
      })
      .sort((a, b) => b.length - a.length);
    const used = [];
    const cuts = state.geometry
      .save()
      .volumes.filter((o) => o.operation === 'subtract' && o.bounds.max.y > 1);
    for (const { x, z, length, dx, dz } of edges) {
      for (const t of [0.25, 0.75, 0.5, 0.12, 0.88]) {
        if (Math.min(t, 1 - t) * length < 0.53) continue;
        const u = x + dx * length * t - dz * 0.14,
          v = z + dz * length * t + dx * 0.14;
        const p = castlePoint(state, [u, v], state.elevation);
        if (
          cuts.some(
            ({ bounds: { min, max } }) =>
              p.x > min.x - 0.8 && p.x < max.x + 0.8 && p.z > min.z - 0.8 && p.z < max.z + 0.8
          )
        )
          continue;
        if (used.some(([a, b]) => Math.hypot(u - a, v - b) < 4)) continue;
        mount(regal ? sconce : lamp, u, v, Math.atan2(-dz, dx), regal ? 2.29 : 2.25, true);
        used.push([u, v]);
        break;
      }
      if (used.length === 2) break;
    }
  }
}

export function dressCasements(rooms, openings, exterior) {
  const glass = HEARTHFOLD_WINDOW_GLAZING;
  for (const {
    window,
    lancet,
    fittedGlass,
    room,
    x,
    z,
    y,
    dx,
    dz,
    width,
    height,
    sill,
    drum,
  } of openings) {
    if (!window) continue;
    const { state, transform } = rooms.get(room);
    const [a, b] = transform([x, z]);
    const scale = lancet
      ? 1
      : Math.max(height / (glass.maxY - glass.minY), width / (glass.maxX - glass.minX));
    const base = fittedGlass
      ? y + sill
      : lancet
        ? y + sill + height - 2 * Math.max(...HEARTHFOLD_CHAPEL_WINDOW_ARCH.map(([, h]) => h))
        : y + sill + height / 2 - (scale * (glass.minY + glass.maxY)) / 2;
    const key =
      fittedGlass ?? (lancet ? HEARTHFOLD_CHAPEL_KIT.interiorWindow : HEARTHFOLD_INTERIOR_WINDOW);
    const mount = (face, u, v, depth, angle) => {
      const p = castlePoint(face, [u + dx * depth, v + dz * depth], base);
      const sash = hearthfoldAuthoredPlacement(face.map, key, p, angle, 'path');
      scaleCastlePlacement(sash, scale);
      face.map.terrain.placeables.push(sash);
    };
    mount(state, a, b, -0.16, Math.atan2(-dx, -dz));
    if (exterior) mount(exterior, x, z, drum ? 0.135 : 0.065, Math.atan2(dx, dz));
  }
}

export function furnishBailey({ scene, outside, rooms }) {
  const place = (id) => fitter(rooms.get(id));
  hall(place);
  provisions(place);
  offices(place);
  household(place);
  custody(place);
  barracks(place);
  workshop(place('delivery'));
  armoury(place('armoury'));
  lodging(place);
  yard(fitter({ state: outside, transform: (n) => n }));
  dressCasements(rooms, outside.openings);
  lights(rooms);
  for (const room of scene.maps.filter(
    (m) => m.locationId === outside.map.locationId && /:bailey:turret-.+-0$/.test(m.id)
  ))
    dressWatchRoom(room, scene.connections);
}
