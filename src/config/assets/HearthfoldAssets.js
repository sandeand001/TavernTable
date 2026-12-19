import { HEARTHFOLD_CITY_ASSETS } from './HearthfoldCityAssets.js';
import { HEARTHFOLD_COMMERCE_ASSETS } from './HearthfoldCommerceAssets.js';
import { HEARTHFOLD_CRAFT_ASSETS } from './HearthfoldCraftAssets.js';
import { HEARTHFOLD_HOSPITALITY_ASSETS } from './HearthfoldHospitalityAssets.js';
import { HEARTHFOLD_CIVIC_ASSETS } from './HearthfoldCivicAssets.js';
import { HEARTHFOLD_SERVICES_ASSETS } from './HearthfoldServicesAssets.js';
import { HEARTHFOLD_DEFENCE_ASSETS } from './HearthfoldDefenceAssets.js';
import { HEARTHFOLD_CASTLE_ORIGINALS } from './HearthfoldCastleOriginals.js';
import { HEARTHFOLD_ALDER_TURRET_ASSETS } from './HearthfoldAlderTurretAssets.js';
import { HEARTHFOLD_ALDER_HALL_ASSETS } from './HearthfoldAlderHallAssets.js';
import { ALDER_INTAKE_REVEAL_ASSETS } from './HearthfoldAlderEntryAssets.js';
import {
  HEARTHFOLD_BAILEY_ASSETS,
  baileyRangeAssets,
  baileySlateAssets,
} from './HearthfoldBaileyAssets.js';
import { SPIRE_LANCET, spireKit } from './HearthfoldSpireAssets.js';
import { minsterKit } from './HearthfoldMinsterAssets.js';
import { minsterDefenceKit } from './HearthfoldMinsterDefenceAssets.js';
import { minsterWatchKit } from './HearthfoldMinsterWatchAssets.js';
import {
  HEARTHFOLD_INTERIORS_ASSETS,
  HEARTHFOLD_INTERIORS_KIT,
} from './HearthfoldInteriorsAssets.js';

export const HEARTHFOLD_KEY_ID = 'hearthfold-v1';
export const HEARTHFOLD_CAVE_FLOOR_OFFSET = -0.075;
export const HEARTHFOLD_CAVE_GRID_LINE_OFFSET = 0.045;
export const HEARTHFOLD_DUNGEON_WALL = 'hearthfold-dungeon-wall';
export const HEARTHFOLD_DUNGEON_TORCH = 'hearthfold-dungeon-torch';
export const HEARTHFOLD_INTERIOR_WINDOW = 'hearthfold-tavern-interior-window';
// Measured source glazing and complete frame, in metres.
export const HEARTHFOLD_WINDOW_GLAZING = Object.freeze({
  minX: -0.4,
  maxX: 0.4,
  minY: 0.235,
  maxY: 1.235,
  z: -0.157,
});
const interiorWindowBounds = {
  min: { x: -0.6300910711, y: 0, z: -0.215 },
  max: { x: 0.6298816204, y: 1.5111970901, z: 0.12 },
};
function windowFrameBoundsFeet(min, max) {
  const feet = ([x, y, z]) => Object.freeze({ x: (x * 20) / 3, y: (y * 20) / 3, z: (z * 20) / 3 });
  return Object.freeze({ min: feet(min), max: feet(max) });
}
export const HEARTHFOLD_COTTAGE_VERSION = 'hearthfold-cottage-v1';
export const HEARTHFOLD_LOG_HOME_VERSION = 'hearthfold-log-home-v1';
export const HEARTHFOLD_VILLAGE_SHOP_VERSION = 'hearthfold-village-shop-v1';
export const HEARTHFOLD_TOWNHOUSE_VERSION = 'hearthfold-townhouse-v1';
export const HEARTHFOLD_SMITHY_VERSION = 'hearthfold-smithy-v1';
export const HEARTHFOLD_BAKERY_VERSION = 'hearthfold-bakery-v1';
export const HEARTHFOLD_CARPENTER_VERSION = 'hearthfold-carpenter-v1';
export const HEARTHFOLD_COOPER_VERSION = 'hearthfold-cooper-v1';
export const HEARTHFOLD_WEAVER_VERSION = 'hearthfold-weaver-v1';
export const HEARTHFOLD_TAILOR_VERSION = 'hearthfold-tailor-v1';
export const HEARTHFOLD_HERBALIST_VERSION = 'hearthfold-herbalist-v1';
export const HEARTHFOLD_HEALER_VERSION = 'hearthfold-healer-v1';
export const HEARTHFOLD_INN_VERSION = 'hearthfold-inn-v1';
export const HEARTHFOLD_INN_FACADE_WINDOWS = 'hearthfold-inn-guest-windows-v1';
export const HEARTHFOLD_TAVERN_VERSION = 'hearthfold-l-tavern-v1';
export const HEARTHFOLD_MERCHANT_VERSION = 'hearthfold-merchant-residence-v1';
export const HEARTHFOLD_BARN_VERSION = 'hearthfold-barn-v1';
export const HEARTHFOLD_CHAPEL_VERSION = 'hearthfold-chapel-v1';
export const HEARTHFOLD_FARMHOUSE_VERSION = 'hearthfold-farmhouse-v1';
export const HEARTHFOLD_STABLE_VERSION = 'hearthfold-stable-v1';
export const HEARTHFOLD_GRANARY_VERSION = 'hearthfold-granary-v1';
export const HEARTHFOLD_BUILDING_VERSIONS = Object.freeze([
  HEARTHFOLD_COTTAGE_VERSION,
  HEARTHFOLD_LOG_HOME_VERSION,
  HEARTHFOLD_VILLAGE_SHOP_VERSION,
  HEARTHFOLD_TOWNHOUSE_VERSION,
  HEARTHFOLD_SMITHY_VERSION,
  HEARTHFOLD_BAKERY_VERSION,
  HEARTHFOLD_CARPENTER_VERSION,
  HEARTHFOLD_COOPER_VERSION,
  HEARTHFOLD_WEAVER_VERSION,
  HEARTHFOLD_TAILOR_VERSION,
  HEARTHFOLD_HERBALIST_VERSION,
  HEARTHFOLD_HEALER_VERSION,
  HEARTHFOLD_INN_VERSION,
  HEARTHFOLD_TAVERN_VERSION,
  HEARTHFOLD_MERCHANT_VERSION,
  HEARTHFOLD_BARN_VERSION,
  HEARTHFOLD_CHAPEL_VERSION,
  HEARTHFOLD_FARMHOUSE_VERSION,
  HEARTHFOLD_STABLE_VERSION,
  HEARTHFOLD_GRANARY_VERSION,
  ...HEARTHFOLD_VILLAGE_SUPPORT_VERSIONS,
]);
export const HEARTHFOLD_COTTAGE_KIT = Object.freeze({
  wall: 'hearthfold-cottage-wall',
  doorWall: 'hearthfold-cottage-door-wall',
  windowWall: 'hearthfold-cottage-window-wall',
  corner: 'hearthfold-cottage-corner',
  gable: 'hearthfold-cottage-gable',
  foundation: 'hearthfold-cottage-foundation',
  foundationCorner: 'hearthfold-cottage-foundation-corner',
  floor: 'hearthfold-cottage-floor',
  roofEave: 'hearthfold-cottage-roof-eave',
  roofMid: 'hearthfold-cottage-roof-mid',
  roofRidge: 'hearthfold-cottage-roof-ridge',
  roofVergeEave: 'hearthfold-cottage-roof-verge-eave',
  roofVergeMid: 'hearthfold-cottage-roof-verge-mid',
  chimneyBase: 'hearthfold-cottage-chimney-base',
  chimneyStack: 'hearthfold-cottage-chimney-stack',
  chimneyCap: 'hearthfold-cottage-chimney-cap',
  bed: 'hearthfold-cottage-bed',
  table: 'hearthfold-cottage-table',
  chair: 'hearthfold-cottage-chair',
  bookshelf: 'hearthfold-cottage-bookshelf',
  hearth: 'hearthfold-cottage-hearth',
  rug: 'hearthfold-cottage-rug',
  wovenRug: 'hearthfold-cottage-woven-rug',
});
export const HEARTHFOLD_LOG_HOME_KIT = Object.freeze({
  wall: 'hearthfold-log-home-wall',
  doorWall: 'hearthfold-log-home-door-wall',
  windowWall: 'hearthfold-log-home-window-wall',
  corner: 'hearthfold-log-home-corner',
  gable: 'hearthfold-log-home-gable',
  roofEave: 'hearthfold-log-home-slate-eave',
  roofRidge: 'hearthfold-log-home-slate-ridge',
  roofVergeEave: 'hearthfold-log-home-slate-verge',
  stove: 'hearthfold-log-home-stove',
  table: 'hearthfold-log-home-round-table',
});
export const HEARTHFOLD_VILLAGE_SHOP_KIT = Object.freeze({
  wall: 'hearthfold-village-shop-wall',
  doorWall: 'hearthfold-village-shop-door-wall',
  windowWall: 'hearthfold-village-shop-window-wall',
  shopfront: 'hearthfold-village-shop-shopfront',
  corner: 'hearthfold-village-shop-corner',
  gable: 'hearthfold-village-shop-gable',
  roofEave: 'hearthfold-village-shop-tile-eave',
  roofRidge: 'hearthfold-village-shop-tile-ridge',
  roofVergeEave: 'hearthfold-village-shop-tile-verge',
  counter: 'hearthfold-village-shop-counter',
  shelves: 'hearthfold-village-shop-shelves',
  crate: 'hearthfold-village-shop-crate',
  barrel: 'hearthfold-village-shop-barrel',
});
export const HEARTHFOLD_SHELF_FINISHES = Object.freeze({
  green: Object.freeze({ variantKey: 'hearthfold-shelf-finish-green', color: null }),
  wood: Object.freeze({ variantKey: 'hearthfold-shelf-finish-wood', color: 0xa18b6b }),
  blue: Object.freeze({ variantKey: 'hearthfold-shelf-finish-blue', color: 0x627b91 }),
  burgundy: Object.freeze({ variantKey: 'hearthfold-shelf-finish-burgundy', color: 0x835764 }),
});
export function getHearthfoldShelfFinish(variantKey) {
  if (typeof variantKey !== 'string' || !variantKey.startsWith('hearthfold-shelf-finish-'))
    return null;
  const finish = Object.values(HEARTHFOLD_SHELF_FINISHES).find(
    (candidate) => candidate.variantKey === variantKey
  );
  if (!finish) throw new Error('The Hearthfold shelf finish is invalid');
  return finish;
}
// The jar reuses this atlas strip; normalized frame coordinates keep it out of the paint mask.
export const HEARTHFOLD_SHELF_PAINT_MASK = Object.freeze({
  uvMin: Object.freeze([0.8045, 0.633]),
  uvMax: Object.freeze([0.821, 0.742]),
  sideX: 0.195,
  topY: 0.72,
  baseY: 0.075,
  referenceLuminance: 0.176846,
});
export const HEARTHFOLD_TOWNHOUSE_KIT = Object.freeze({
  wall: 'hearthfold-townhouse-brick-wall',
  doorWall: 'hearthfold-townhouse-brick-door-wall',
  windowWall: 'hearthfold-townhouse-brick-window-wall',
  corner: 'hearthfold-townhouse-brick-corner',
  gable: HEARTHFOLD_COTTAGE_KIT.gable,
  roofEave: HEARTHFOLD_VILLAGE_SHOP_KIT.roofEave,
  roofMid: 'hearthfold-townhouse-tile-mid',
  roofRidge: HEARTHFOLD_VILLAGE_SHOP_KIT.roofRidge,
  roofVergeEave: HEARTHFOLD_VILLAGE_SHOP_KIT.roofVergeEave,
  roofVergeMid: 'hearthfold-townhouse-tile-verge-mid',
  storeyBeam: 'hearthfold-townhouse-storey-beam',
  stairs: 'hearthfold-townhouse-straight-stairs',
  bed: 'hearthfold-townhouse-double-bed',
  desk: 'hearthfold-townhouse-writing-desk',
  wardrobe: 'hearthfold-townhouse-wardrobe',
  bench: 'hearthfold-townhouse-settle',
});
export const HEARTHFOLD_SMITHY_KIT = Object.freeze({
  source: 'hearthfold-smithy-source',
  base: 'hearthfold-smithy-base',
  roof: 'hearthfold-smithy-roof',
  quench: 'hearthfold-smithy-quench-trough',
});
export const HEARTHFOLD_BAKERY_KIT = Object.freeze({
  oven: 'hearthfold-bakery-oven',
  bread: 'hearthfold-bakery-bread',
  grain: 'hearthfold-bakery-grain',
  sign: 'hearthfold-bakery-sign',
});
export const HEARTHFOLD_CARPENTER_KIT = Object.freeze({
  barnWall: 'hearthfold-carpenter-barn-wall',
  gable: 'hearthfold-carpenter-timber-gable',
  workbench: 'hearthfold-carpenter-workbench',
  lumber: 'hearthfold-carpenter-lumber-stack',
  sawhorse: 'hearthfold-carpenter-sawhorse',
  rack: 'hearthfold-carpenter-tool-rack',
});
export const HEARTHFOLD_COOPER_KIT = Object.freeze({
  hip: 'hearthfold-cooper-slate-hip',
  bench: 'hearthfold-cooper-bench',
  horse: 'hearthfold-cooper-shaving-horse',
  barrels: 'hearthfold-cooper-barrels',
});
export const HEARTHFOLD_WEAVER_KIT = Object.freeze({
  roofMid: 'hearthfold-weaver-slate-mid',
  roofVergeMid: 'hearthfold-weaver-slate-verge-mid',
  loom: 'hearthfold-weaver-loom',
  wheel: 'hearthfold-weaver-spinning-wheel',
  yarn: 'hearthfold-weaver-yarn-basket',
  clothesline: 'hearthfold-weaver-clothesline',
});
export const HEARTHFOLD_TAILOR_KIT = Object.freeze({
  hip: 'hearthfold-tailor-tile-hip',
  table: 'hearthfold-tailor-table',
  cloth: 'hearthfold-tailor-cloth-crate',
});
export const HEARTHFOLD_CLOTH_PALETTES = Object.freeze({
  earth: Object.freeze({
    variantKey: 'hearthfold-cloth-palette-earth',
    colors: Object.freeze([0xbe7849, 0x7e8d62, 0xd1be94, 0x4e688c]),
  }),
  coastal: Object.freeze({
    variantKey: 'hearthfold-cloth-palette-coastal',
    colors: Object.freeze([0x438987, 0x809fb2, 0xd9c9a8, 0xc18174]),
  }),
  jewel: Object.freeze({
    variantKey: 'hearthfold-cloth-palette-jewel',
    colors: Object.freeze([0x895681, 0x556ba2, 0x43876e, 0xb9914a]),
  }),
  warm: Object.freeze({
    variantKey: 'hearthfold-cloth-palette-warm',
    colors: Object.freeze([0x9e5665, 0xb47656, 0xcba95a, 0x8ca082]),
  }),
});
export function getHearthfoldClothPalette(variantKey) {
  if (typeof variantKey !== 'string' || !variantKey.startsWith('hearthfold-cloth-palette-'))
    return null;
  const palette = Object.values(HEARTHFOLD_CLOTH_PALETTES).find(
    (candidate) => candidate.variantKey === variantKey
  );
  if (!palette) throw new Error('The Hearthfold cloth palette is invalid');
  return palette;
}
// Measured fabric atlas regions; the crate, nails and wooden spindle ends use other UVs.
export const HEARTHFOLD_CLOTH_PAINT_MASKS = Object.freeze(
  [
    { uvMin: [0.5458, 0.6525], uvMax: [0.5792, 0.742], luminance: 0.112649 },
    { uvMin: [0.6708, 0.6388], uvMax: [0.7042, 0.7353], luminance: 0.133519 },
    { uvMin: [0.7958, 0.6601], uvMax: [0.8284, 0.7353], luminance: 0.157447 },
    { uvMin: [0.6708, 0.1488], uvMax: [0.7042, 0.2362], luminance: 0.267711 },
  ].map((mask) =>
    Object.freeze({
      ...mask,
      uvMin: Object.freeze(mask.uvMin),
      uvMax: Object.freeze(mask.uvMax),
    })
  )
);
export const HEARTHFOLD_HERBALIST_KIT = Object.freeze({
  wall: 'hearthfold-herbalist-stone-wall',
  doorWall: 'hearthfold-herbalist-stone-door-wall',
  windowWall: 'hearthfold-herbalist-stone-window-wall',
  corner: 'hearthfold-herbalist-stone-corner',
  gable: 'hearthfold-herbalist-stone-gable',
  dryingRack: 'hearthfold-herbalist-drying-rack',
  distiller: 'hearthfold-herbalist-distiller',
  sign: 'hearthfold-herbalist-sign',
  lavender: 'hearthfold-herbalist-lavender',
});
export const HEARTHFOLD_HEALER_KIT = Object.freeze({
  cabinet: 'hearthfold-healer-glass-cabinet',
  basin: 'hearthfold-healer-stone-basin',
});
export const HEARTHFOLD_INN_KIT = Object.freeze({
  jettyBeam: 'hearthfold-inn-jetty-beam',
  jettyCorner: 'hearthfold-inn-jetty-corner',
  bunkBed: 'hearthfold-inn-bunk-bed',
  nightstand: 'hearthfold-inn-nightstand',
  blanketChest: 'hearthfold-inn-blanket-chest',
  paddedChair: 'hearthfold-inn-padded-chair',
  doorFrame: 'hearthfold-inn-door-frame',
});
export const HEARTHFOLD_BEDDING_PALETTES = Object.freeze({
  earth: Object.freeze({
    variantKey: 'hearthfold-bedding-earth',
    colors: Object.freeze([0x9b6147, 0x788365]),
  }),
  blue: Object.freeze({
    variantKey: 'hearthfold-bedding-blue',
    colors: Object.freeze([0x537a92, 0xbda05d]),
  }),
  plum: Object.freeze({
    variantKey: 'hearthfold-bedding-plum',
    colors: Object.freeze([0x876b89, 0x648f8b]),
  }),
  ochre: Object.freeze({
    variantKey: 'hearthfold-bedding-ochre',
    colors: Object.freeze([0xa58c54, 0x995d56]),
  }),
});
export function getHearthfoldBeddingPalette(variantKey) {
  if (typeof variantKey !== 'string' || !variantKey.startsWith('hearthfold-bedding-')) return null;
  const palette = Object.values(HEARTHFOLD_BEDDING_PALETTES).find(
    (p) => p.variantKey === variantKey
  );
  if (!palette) throw new Error('The Hearthfold bedding palette is invalid');
  return palette;
}
// Measured UVs and prepared-model positions keep paint off sheets, pillows and timber.
const beddingPaintMasks = Object.freeze(
  Object.fromEntries(
    [
      [
        HEARTHFOLD_TOWNHOUSE_KIT.bed,
        [
          {
            uvMin: [0.5458, 0.68],
            uvMax: [0.5792, 0.737],
            luminance: 0.08997259,
            min: [-0.44, 0.14, -0.24],
            max: [0.44, 0.27, 0.52],
          },
        ],
      ],
      [
        HEARTHFOLD_INN_KIT.bunkBed,
        [
          {
            uvMin: [0.5458, 0.68],
            uvMax: [0.5792, 0.737],
            luminance: 0.08997259,
            min: [-0.24, 0.17, -0.25],
            max: [0.285, 0.26, 0.51],
          },
          {
            uvMin: [0.7958, 0.645],
            uvMax: [0.829, 0.692],
            luminance: 0.21890593,
            min: [-0.215, 0.585, -0.25],
            max: [0.285, 0.675, 0.51],
          },
        ],
      ],
    ].map(([key, masks]) => [
      key,
      Object.freeze(
        masks.map((mask) =>
          Object.freeze({
            ...mask,
            uvMin: Object.freeze(mask.uvMin),
            uvMax: Object.freeze(mask.uvMax),
            min: Object.freeze(mask.min),
            max: Object.freeze(mask.max),
          })
        )
      ),
    ])
  )
);
export function getHearthfoldBeddingPaintMasks(modelKey) {
  return Object.hasOwn(beddingPaintMasks, modelKey) ? beddingPaintMasks[modelKey] : null;
}
export const HEARTHFOLD_TAVERN_KIT = Object.freeze({
  valley: 'hearthfold-tavern-tile-valley',
  stool: 'hearthfold-tavern-bar-stool',
  mugs: 'hearthfold-tavern-mugs',
  chandelier: 'hearthfold-tavern-chandelier',
  interiorWindow: HEARTHFOLD_INTERIOR_WINDOW,
});
export const HEARTHFOLD_MERCHANT_KIT = Object.freeze({
  apples: 'hearthfold-merchant-apples',
  scales: 'hearthfold-merchant-scales',
});
export const HEARTHFOLD_DECOR_KIT = Object.freeze({
  flour: 'hearthfold-decor-flour-sack',
  shelf: 'hearthfold-decor-wall-shelf',
  jars: 'hearthfold-decor-jars-shelf',
  bottles: 'hearthfold-decor-wine-bottles',
  bread: 'hearthfold-decor-bread-board',
  candles: 'hearthfold-decor-table-candles',
  bowls: 'hearthfold-decor-bowls',
  sofa: 'hearthfold-decor-cottage-sofa',
  plant: 'hearthfold-decor-hanging-plant',
  potions: 'hearthfold-decor-potion-rack',
  grapes: 'hearthfold-decor-grape-crate',
  pears: 'hearthfold-decor-pear-crate',
  spices: 'hearthfold-decor-spice-sacks',
  warpingBoard: 'hearthfold-decor-warping-board',
  shears: 'hearthfold-decor-tailor-shears',
  smithRack: 'hearthfold-decor-smith-tool-rack',
  coal: 'hearthfold-decor-coal-bin',
  offering: 'hearthfold-decor-offering-table',
});
export const HEARTHFOLD_BARN_KIT = Object.freeze({
  wall: 'hearthfold-barn-stud-wall',
  hay: 'hearthfold-barn-hay-bale',
  straw: 'hearthfold-barn-straw-crate',
  wheat: 'hearthfold-barn-wheat-sheaf',
});
export const HEARTHFOLD_CHAPEL_KIT = Object.freeze({
  wall: 'hearthfold-chapel-wall',
  doorWall: 'hearthfold-chapel-door-frame',
  windowWall: 'hearthfold-chapel-window-wall',
  interiorWindow: 'hearthfold-chapel-interior-window',
  corner: 'hearthfold-chapel-buttress',
  gableSource: 'hearthfold-chapel-rose-gable',
  roseWindow: 'hearthfold-chapel-rose-window',
  gableWall: 'hearthfold-chapel-rose-gable-wall',
  gableRoof: 'hearthfold-chapel-rose-gable-roof',
  roof: 'hearthfold-chapel-slate-roof',
  floor: 'hearthfold-chapel-nave-floor',
  interiorFloor: 'hearthfold-chapel-interior-floor',
  steps: 'hearthfold-chapel-entrance-steps',
  altar: 'hearthfold-chapel-altar',
  pew: 'hearthfold-chapel-pew',
  candles: 'hearthfold-chapel-votive-rack',
});
// Glass arch in normalized model coordinates, from left spring to right spring.
export const HEARTHFOLD_CHAPEL_WINDOW_ARCH = Object.freeze(
  [
    [-0.325, 1.43],
    [-0.32138, 1.49391],
    [-0.31058, 1.557],
    [-0.29274, 1.61848],
    [-0.26807, 1.67754],
    [-0.2369, 1.73345],
    [-0.19963, 1.78549],
    [-0.15672, 1.83299],
    [-0.10873, 1.87535],
    [-0.05626, 1.91203],
    [0, 1.94255],
    [0.05626, 1.91203],
    [0.10873, 1.87535],
    [0.15672, 1.83299],
    [0.19963, 1.78549],
    [0.2369, 1.73345],
    [0.26807, 1.67754],
    [0.29274, 1.61848],
    [0.31058, 1.557],
    [0.32138, 1.49391],
    [0.325, 1.43],
  ].map(Object.freeze)
);
export const HEARTHFOLD_INTERIOR_WINDOWS = Object.freeze([
  HEARTHFOLD_INTERIOR_WINDOW,
  HEARTHFOLD_CHAPEL_KIT.interiorWindow,
  SPIRE_LANCET,
  ...new Set(HEARTHFOLD_VILLAGE_WINDOW_VARIANTS.map((part) => part.interiorModelKey)),
]);
export const HEARTHFOLD_WALL_MOUNTED_FURNISHINGS = Object.freeze([
  HEARTHFOLD_INTERIORS_KIT.tapestry,
  HEARTHFOLD_INTERIORS_KIT.scrollRack,
  HEARTHFOLD_CARPENTER_KIT.rack,
  HEARTHFOLD_HERBALIST_KIT.dryingRack,
  HEARTHFOLD_DECOR_KIT.shelf,
  HEARTHFOLD_DECOR_KIT.plant,
  HEARTHFOLD_DECOR_KIT.warpingBoard,
  HEARTHFOLD_DECOR_KIT.shears,
  HEARTHFOLD_DECOR_KIT.smithRack,
]);
export const HEARTHFOLD_BUILDING_WALLS = Object.freeze({
  town: 'hearthfold-mod-wall-plaster',
  city: 'hearthfold-mod-wall-brick',
  castle: 'hearthfold-mod-wall-stone',
});
export const HEARTHFOLD_BUILDING_ROOFS = Object.freeze({
  town: 'hearthfold-mod-roof-thatch',
  city: 'hearthfold-mod-roof-tile',
  castle: 'hearthfold-mod-roof-tile',
});
export const HEARTHFOLD_INTERIOR_WALLS = Object.freeze({
  dungeon: HEARTHFOLD_DUNGEON_WALL,
  town: HEARTHFOLD_BUILDING_WALLS.town,
  ruinedTown: HEARTHFOLD_BUILDING_WALLS.town,
  city: HEARTHFOLD_BUILDING_WALLS.city,
  ruinedUrban: HEARTHFOLD_BUILDING_WALLS.city,
  castle: HEARTHFOLD_BUILDING_WALLS.castle,
  cliffsideCastle: HEARTHFOLD_BUILDING_WALLS.castle,
  mountainCastle: HEARTHFOLD_BUILDING_WALLS.castle,
  ruinedCastle: HEARTHFOLD_BUILDING_WALLS.castle,
});
export const HEARTHFOLD_CAVE_BIOMES = Object.freeze([
  'cavern',
  'fungalGrove',
  'crystalFields',
  'crystalSpires',
]);

export const HEARTHFOLD_BIOME_WEIGHTS = Object.freeze({
  forestTemperate: {
    'hearthfold-oak-01': 7,
    'hearthfold-oak-02': 6,
    'hearthfold-birch-01': 5,
    'hearthfold-maple-01': 4,
    'hearthfold-willow-01': 4,
    'hearthfold-bush-round-01': 0.8,
    'hearthfold-bush-flowering-01': 0.6,
    'hearthfold-fern-arching-01': 0.4,
    'hearthfold-grass-tuft-01': 0.3,
    'hearthfold-mushroom-toadstool-01': 0.2,
    'hearthfold-boulder-01': 0.2,
    'hearthfold-boulder-02': 0.2,
  },
  forestConifer: {
    'hearthfold-pine-01': 6,
    'hearthfold-pine-02': 5,
    'hearthfold-spruce-01': 5,
    'hearthfold-spruce-02': 4,
    'hearthfold-juniper-02': 2,
    'hearthfold-bush-round-01': 0.8,
    'hearthfold-fern-arching-01': 0.4,
    'hearthfold-grass-tuft-01': 0.3,
    'hearthfold-mushroom-toadstool-01': 0.2,
    'hearthfold-boulder-01': 0.2,
    'hearthfold-boulder-02': 0.2,
  },
  cavern: {
    'hearthfold-cave-column-01': 7,
    'hearthfold-boulder-01': 1.5,
    'hearthfold-boulder-02': 1.5,
    'hearthfold-mushroom-toadstool-01': 0.8,
  },
  grassland: {
    'hearthfold-grass-tall-01': 8,
    'hearthfold-grass-tall-02': 6,
    'hearthfold-grass-tuft-01': 5,
    'hearthfold-bush-round-01': 2,
    'hearthfold-oak-01': 1,
    'hearthfold-birch-01': 0.6,
    'hearthfold-boulder-01': 0.5,
  },
  hills: {
    'hearthfold-pine-01': 4,
    'hearthfold-oak-01': 4,
    'hearthfold-birch-01': 2,
    'hearthfold-boulder-01': 3,
    'hearthfold-boulder-02': 2,
    'hearthfold-grass-tall-01': 1,
    'hearthfold-bush-round-01': 1,
  },
  savanna: {
    'hearthfold-grass-tall-01': 8,
    'hearthfold-grass-tall-02': 6,
    'hearthfold-bush-round-01': 2,
    'hearthfold-oak-02': 1,
    'hearthfold-boulder-01': 1,
  },
  steppe: {
    'hearthfold-grass-tall-01': 8,
    'hearthfold-grass-tall-02': 7,
    'hearthfold-grass-tuft-01': 3,
    'hearthfold-boulder-01': 2,
    'hearthfold-dead-01': 0.8,
  },
  tundra: {
    'hearthfold-snow-fir-01': 3,
    'hearthfold-snow-fir-02': 2,
    'hearthfold-flat-rock-01': 2,
    'hearthfold-boulder-01': 1,
  },
  mountain: {
    'hearthfold-pine-01': 5,
    'hearthfold-spruce-01': 3,
    'hearthfold-boulder-01': 6,
    'hearthfold-boulder-02': 4,
    'hearthfold-cypress-01': 2,
    'hearthfold-flat-rock-01': 1,
  },
  alpine: {
    'hearthfold-snow-fir-01': 4,
    'hearthfold-snow-fir-02': 3,
    'hearthfold-boulder-01': 3,
    'hearthfold-boulder-02': 2,
    'hearthfold-flat-rock-01': 1,
  },
  screeSlope: {
    'hearthfold-flat-rock-01': 6,
    'hearthfold-boulder-01': 3,
    'hearthfold-boulder-02': 2,
  },
  cedarHighlands: {
    'hearthfold-cypress-01': 7,
    'hearthfold-pine-02': 3,
    'hearthfold-spruce-01': 1,
    'hearthfold-boulder-01': 1,
  },
  swamp: {
    'hearthfold-willow-01': 6,
    'hearthfold-dead-01': 3,
    'hearthfold-reeds-01': 5,
    'hearthfold-cattail-01': 4,
    'hearthfold-mushroom-cluster-01': 2,
    'hearthfold-boulder-01': 1,
  },
  wetlands: {
    'hearthfold-reeds-01': 6,
    'hearthfold-cattail-01': 5,
    'hearthfold-willow-01': 3,
    'hearthfold-dead-01': 2,
    'hearthfold-mushroom-cluster-01': 1,
  },
  floodplain: {
    'hearthfold-willow-01': 6,
    'hearthfold-oak-02': 3,
    'hearthfold-reeds-01': 3,
    'hearthfold-cattail-01': 2,
    'hearthfold-bush-round-01': 1,
  },
  bloodMarsh: {
    'hearthfold-dead-01': 5,
    'hearthfold-willow-01': 3,
    'hearthfold-reeds-01': 3,
    'hearthfold-cattail-01': 2,
    'hearthfold-mushroom-cluster-01': 1,
  },
  riverLake: {
    'hearthfold-willow-01': 6,
    'hearthfold-oak-01': 2,
    'hearthfold-reeds-01': 2,
    'hearthfold-cattail-01': 2,
    'hearthfold-boulder-01': 0.5,
  },
  deadForest: { 'hearthfold-dead-01': 5, 'hearthfold-dead-02': 4, 'hearthfold-gnarled-01': 1 },
  orchard: { 'hearthfold-fruit-01': 1 },
  mysticGrove: {
    'hearthfold-ancient-01': 6,
    'hearthfold-blossom-01': 3,
    'hearthfold-mushroom-cluster-01': 2,
    'hearthfold-bluebell-01': 1,
    'hearthfold-bush-flowering-01': 1,
  },
  feywildBloom: {
    'hearthfold-blossom-01': 6,
    'hearthfold-ancient-01': 2,
    'hearthfold-bluebell-01': 3,
    'hearthfold-tulip-01': 3,
    'hearthfold-bush-flowering-01': 2,
  },
  shadowfellForest: {
    'hearthfold-dead-01': 6,
    'hearthfold-dead-02': 5,
    'hearthfold-gnarled-01': 4,
    'hearthfold-pine-02': 1,
    'hearthfold-mushroom-cluster-01': 1,
  },
  ashWastes: {
    'hearthfold-dead-01': 4,
    'hearthfold-dead-02': 3,
    'hearthfold-flat-rock-01': 3,
    'hearthfold-boulder-02': 2,
    'hearthfold-scorched-rock-01': 3,
  },
  wasteland: {
    'hearthfold-dead-01': 4,
    'hearthfold-dead-02': 3,
    'hearthfold-flat-rock-01': 3,
    'hearthfold-boulder-01': 2,
  },
  desertHot: {
    'hearthfold-dune-grass-01': 6,
    'hearthfold-flat-rock-01': 3,
    'hearthfold-thorn-01': 2,
  },
  desertCold: {
    'hearthfold-flat-rock-01': 5,
    'hearthfold-thorn-01': 3,
    'hearthfold-dead-02': 1,
  },
  sandDunes: {
    'hearthfold-dune-grass-01': 5,
    'hearthfold-flat-rock-01': 1,
  },
  oasis: {
    'hearthfold-palm-straight-01': 7,
    'hearthfold-palm-leaning-01': 5,
    'hearthfold-reeds-01': 1,
    'hearthfold-dune-grass-01': 1,
  },
  thornscrub: {
    'hearthfold-thorn-01': 7,
    'hearthfold-dead-02': 2,
    'hearthfold-flat-rock-01': 2,
  },
  glacier: {
    'hearthfold-flat-rock-01': 5,
    'hearthfold-boulder-01': 2,
    'hearthfold-boulder-02': 1,
  },
  coast: {
    'hearthfold-palm-straight-01': 5,
    'hearthfold-palm-leaning-01': 4,
    'hearthfold-dune-grass-01': 4,
    'hearthfold-beach-rock-01': 3,
  },
  ocean: { 'hearthfold-seaweed-01': 1 },
  obsidianPlain: {
    'hearthfold-flat-rock-01': 5,
    'hearthfold-scorched-rock-01': 3,
  },
  fungalGrove: {
    'hearthfold-mushroom-cluster-01': 6,
    'hearthfold-mushroom-toadstool-01': 5,
    'hearthfold-mushroom-glow-01': 3,
    'hearthfold-boulder-01': 0.5,
  },
  crystalFields: {
    'hearthfold-crystal-blue-01': 5,
    'hearthfold-crystal-amber-01': 4,
    'hearthfold-crystal-violet-01': 3,
  },
  crystalSpires: {
    'hearthfold-crystal-violet-01': 6,
    'hearthfold-crystal-blue-01': 4,
    'hearthfold-crystal-amber-01': 2,
  },
  astralPlateau: {
    'hearthfold-crystal-violet-01': 5,
    'hearthfold-crystal-blue-01': 4,
    'hearthfold-rune-obelisk-01': 2,
    'hearthfold-flat-rock-01': 1,
  },
  arcaneLeyNexus: {
    'hearthfold-rune-obelisk-01': 5,
    'hearthfold-crystal-violet-01': 4,
    'hearthfold-crystal-blue-01': 3,
  },
  graveyard: {
    'hearthfold-gravestone-broken-01': 5,
    'hearthfold-gravestone-round-01': 5,
    'hearthfold-dead-01': 1,
  },
  town: {
    'hearthfold-oak-01': 5,
    'hearthfold-birch-01': 4,
    'hearthfold-bush-round-01': 2,
    'hearthfold-bluebell-01': 1,
  },
  city: {
    'hearthfold-oak-01': 5,
    'hearthfold-birch-01': 4,
    'hearthfold-bush-round-01': 2,
  },
  castle: {
    'hearthfold-grass-tuft-01': 10,
    'hearthfold-oak-01': 2,
    'hearthfold-birch-01': 1,
  },
  cliffsideCastle: {
    'hearthfold-flat-rock-01': 10,
    'hearthfold-pine-01': 2,
    'hearthfold-spruce-01': 1,
  },
  mountainCastle: {
    'hearthfold-flat-rock-01': 10,
    'hearthfold-pine-01': 2,
    'hearthfold-snow-fir-01': 1,
  },
  ruinedTown: {
    'hearthfold-dead-01': 5,
    'hearthfold-thorn-01': 3,
    'hearthfold-boulder-01': 2,
  },
  ruinedUrban: {
    'hearthfold-dead-01': 4,
    'hearthfold-thorn-01': 3,
    'hearthfold-scorched-rock-01': 2,
  },
  ruinedCastle: {
    'hearthfold-dead-02': 4,
    'hearthfold-thorn-01': 3,
    'hearthfold-scorched-rock-01': 2,
  },
  dungeon: { 'hearthfold-dungeon-rubble-01': 1 },
});

const scenery = (
  kind,
  category,
  biomes,
  targetHeight,
  entries,
  sourcePack = 'hearthfold-nature-environment'
) =>
  entries.map(([id, source, path, height = targetHeight]) => {
    const variants = Object.freeze([
      ...new Set([
        ...biomes,
        ...Object.keys(HEARTHFOLD_BIOME_WEIGHTS).filter((key) =>
          Object.hasOwn(HEARTHFOLD_BIOME_WEIGHTS[key], id)
        ),
      ]),
    ]);
    return Object.freeze({
      id,
      source,
      path,
      kind,
      category,
      biomes: variants,
      generatedBiomes: variants,
      targetHeight: height,
      sourcePack,
    });
  });

const sceneryAssets = Object.freeze([
  ...HEARTHFOLD_VILLAGE_ASSETS,
  ...HEARTHFOLD_CITY_ASSETS,
  ...HEARTHFOLD_COMMERCE_ASSETS,
  ...HEARTHFOLD_CRAFT_ASSETS,
  ...HEARTHFOLD_HOSPITALITY_ASSETS,
  ...HEARTHFOLD_CIVIC_ASSETS,
  ...HEARTHFOLD_SERVICES_ASSETS,
  ...HEARTHFOLD_DEFENCE_ASSETS,
  ...HEARTHFOLD_CASTLE_ORIGINALS,
  ...HEARTHFOLD_ALDER_TURRET_ASSETS,
  ...HEARTHFOLD_ALDER_HALL_ASSETS,
  ...ALDER_INTAKE_REVEAL_ASSETS,
  ...HEARTHFOLD_INTERIORS_ASSETS,
  ...scenery('tree', 'tree', ['forestTemperate'], 6.2, [
    ['hearthfold-oak-01', 'HF_Nat_Tree_Oak_01', 'assets/protected/hearthfold-oak-01.ttasset'],
    ['hearthfold-oak-02', 'HF_Nat_Tree_Oak_02', 'assets/protected/hearthfold-oak-02.ttasset'],
    ['hearthfold-birch-01', 'HF_Nat_Tree_Birch_01', 'assets/protected/hearthfold-birch-01.ttasset'],
    ['hearthfold-maple-01', 'HF_Nat_Tree_Maple_01', 'assets/protected/hearthfold-maple-01.ttasset'],
    [
      'hearthfold-willow-01',
      'HF_Nat_Tree_Willow_01',
      'assets/protected/hearthfold-willow-01.ttasset',
    ],
  ]),
  ...scenery('tree', 'tree', ['forestConifer'], 6.2, [
    ['hearthfold-pine-01', 'HF_Nat_Tree_Pine_01', 'assets/protected/hearthfold-pine-01.ttasset'],
    [
      'hearthfold-pine-02',
      'HF_Nat_Tree_Pine_02',
      'assets/protected/hearthfold-pine-02.ttasset',
      5.4,
    ],
    [
      'hearthfold-spruce-01',
      'HF_Nat_Tree_Spruce_01',
      'assets/protected/hearthfold-spruce-01.ttasset',
      4.5,
    ],
    [
      'hearthfold-spruce-02',
      'HF_Nat_Tree_Spruce_02',
      'assets/protected/hearthfold-spruce-02.ttasset',
      3.5,
    ],
  ]),
  ...scenery('bush', 'bush', ['forestConifer'], 1.4, [
    [
      'hearthfold-juniper-02',
      'HF_Nat_Tree_Juniper_02',
      'assets/protected/hearthfold-juniper-02.ttasset',
    ],
  ]),
  ...scenery('tree', 'tree', [], 5.2, [
    ['hearthfold-dead-01', 'HF_Nat_Tree_Dead_01', 'assets/protected/hearthfold-dead-01.ttasset'],
    [
      'hearthfold-dead-02',
      'HF_Nat_Tree_Dead_02',
      'assets/protected/hearthfold-dead-02.ttasset',
      4.1,
    ],
    [
      'hearthfold-snow-fir-01',
      'HF_Nat_Tree_Fir_Snow_01',
      'assets/protected/hearthfold-snow-fir-01.ttasset',
      4.6,
    ],
    [
      'hearthfold-snow-fir-02',
      'HF_Nat_Tree_Fir_Snow_02',
      'assets/protected/hearthfold-snow-fir-02.ttasset',
      3.8,
    ],
    [
      'hearthfold-cypress-01',
      'HF_Nat_Tree_Cypress_01',
      'assets/protected/hearthfold-cypress-01.ttasset',
    ],
    [
      'hearthfold-fruit-01',
      'HF_Nat_Tree_Fruit_01',
      'assets/protected/hearthfold-fruit-01.ttasset',
      4,
    ],
    [
      'hearthfold-ancient-01',
      'HF_Nat_Tree_Ancient_01',
      'assets/protected/hearthfold-ancient-01.ttasset',
      6.5,
    ],
    [
      'hearthfold-blossom-01',
      'HF_Nat_Tree_Blossom_01',
      'assets/protected/hearthfold-blossom-01.ttasset',
      4.4,
    ],
  ]),
  ...scenery('grass', 'grass', [], 0.8, [
    [
      'hearthfold-grass-tall-01',
      'HF_Nat_Grass_Tall_01',
      'assets/protected/hearthfold-grass-tall-01.ttasset',
    ],
    [
      'hearthfold-grass-tall-02',
      'HF_Nat_Grass_Tall_02',
      'assets/protected/hearthfold-grass-tall-02.ttasset',
      0.65,
    ],
    [
      'hearthfold-reeds-01',
      'HF_Nat_Reeds_Marsh_01',
      'assets/protected/hearthfold-reeds-01.ttasset',
      1.1,
    ],
    [
      'hearthfold-cattail-01',
      'HF_Nat_Cattail_Pond_01',
      'assets/protected/hearthfold-cattail-01.ttasset',
      1.1,
    ],
  ]),
  ...scenery('pebble', 'rock', [], 0.25, [
    [
      'hearthfold-flat-rock-01',
      'HF_Nat_Rock_Flat_01',
      'assets/protected/hearthfold-flat-rock-01.ttasset',
    ],
  ]),
  ...scenery('fungus', 'mushroom', [], 0.5, [
    [
      'hearthfold-mushroom-cluster-01',
      'HF_Nat_Mushroom_Cluster_01',
      'assets/protected/hearthfold-mushroom-cluster-01.ttasset',
    ],
  ]),
  ...scenery('flower', 'flower', [], 0.5, [
    [
      'hearthfold-bluebell-01',
      'HF_Nat_Flower_Bluebell_01',
      'assets/protected/hearthfold-bluebell-01.ttasset',
      0.45,
    ],
    [
      'hearthfold-tulip-01',
      'HF_Nat_Flower_Tulip_01',
      'assets/protected/hearthfold-tulip-01.ttasset',
    ],
  ]),
  ...scenery(
    'tree',
    'tree',
    [],
    5.5,
    [
      [
        'hearthfold-palm-straight-01',
        'HF_Hbr_Palm_Tree_Straight_01',
        'assets/protected/hearthfold-palm-straight-01.ttasset',
      ],
      [
        'hearthfold-palm-leaning-01',
        'HF_Hbr_Palm_Tree_Leaning_01',
        'assets/protected/hearthfold-palm-leaning-01.ttasset',
      ],
    ],
    'hearthfold-harbor-coast'
  ),
  ...scenery(
    'grass',
    'grass',
    [],
    0.8,
    [
      [
        'hearthfold-dune-grass-01',
        'HF_Hbr_Grass_Dune_01',
        'assets/protected/hearthfold-dune-grass-01.ttasset',
      ],
      [
        'hearthfold-seaweed-01',
        'HF_Hbr_Seaweed_Pile_01',
        'assets/protected/hearthfold-seaweed-01.ttasset',
        0.2,
      ],
    ],
    'hearthfold-harbor-coast'
  ),
  ...scenery(
    'pebble',
    'rock',
    [],
    0.45,
    [
      [
        'hearthfold-beach-rock-01',
        'HF_Hbr_Rock_Beach_Smooth_01',
        'assets/protected/hearthfold-beach-rock-01.ttasset',
      ],
    ],
    'hearthfold-harbor-coast'
  ),
  ...scenery(
    'bush',
    'bush',
    [],
    1.0,
    [
      [
        'hearthfold-thorn-01',
        'HF_Tmp_Bush_Thorn_Dead_01',
        'assets/protected/hearthfold-thorn-01.ttasset',
      ],
    ],
    'hearthfold-temple-graveyard'
  ),
  ...scenery(
    'prop',
    'prop',
    [],
    1.0,
    [
      [
        'hearthfold-gravestone-broken-01',
        'HF_Tmp_Gravestone_Broken_01',
        'assets/protected/hearthfold-gravestone-broken-01.ttasset',
        0.6,
      ],
      [
        'hearthfold-gravestone-round-01',
        'HF_Tmp_Gravestone_Round_01',
        'assets/protected/hearthfold-gravestone-round-01.ttasset',
      ],
    ],
    'hearthfold-temple-graveyard'
  ),
  ...scenery(
    'tree',
    'tree',
    [],
    5.0,
    [
      [
        'hearthfold-gnarled-01',
        'HF_Tmp_Tree_Gnarled_Crooked_01',
        'assets/protected/hearthfold-gnarled-01.ttasset',
      ],
    ],
    'hearthfold-temple-graveyard'
  ),
  ...scenery(
    'rock',
    'rock',
    [],
    0.8,
    [
      [
        'hearthfold-scorched-rock-01',
        'HF_Min_Scorched_Rocks_01',
        'assets/protected/hearthfold-scorched-rock-01.ttasset',
      ],
    ],
    'hearthfold-mines-caves-ruins'
  ),
  ...scenery(
    'crystal',
    'rock',
    [],
    2.2,
    [
      [
        'hearthfold-crystal-amber-01',
        'HF_Min_Crystal_Formation_Floor_Amber_01',
        'assets/protected/hearthfold-crystal-amber-01.ttasset',
      ],
      [
        'hearthfold-crystal-blue-01',
        'HF_Min_Crystal_Formation_Floor_Blue_01',
        'assets/protected/hearthfold-crystal-blue-01.ttasset',
      ],
      [
        'hearthfold-crystal-violet-01',
        'HF_Min_Crystal_Formation_Floor_Violet_01',
        'assets/protected/hearthfold-crystal-violet-01.ttasset',
      ],
    ],
    'hearthfold-mines-caves-ruins'
  ),
  ...scenery(
    'prop',
    'prop',
    [],
    3.0,
    [
      [
        'hearthfold-rune-obelisk-01',
        'HF_Min_Rune_Obelisk_01',
        'assets/protected/hearthfold-rune-obelisk-01.ttasset',
      ],
    ],
    'hearthfold-mines-caves-ruins'
  ),
  ...scenery(
    'fungus',
    'mushroom',
    [],
    0.6,
    [
      [
        'hearthfold-mushroom-glow-01',
        'HF_Dun_Mushroom_Glow_01',
        'assets/protected/hearthfold-mushroom-glow-01.ttasset',
      ],
    ],
    'hearthfold-dungeon'
  ),
  ...scenery(
    'pebble',
    'rock',
    [],
    0.2,
    [
      [
        'hearthfold-dungeon-rubble-01',
        'HF_Dun_Rubble_Small_01',
        'assets/protected/hearthfold-dungeon-rubble-01.ttasset',
      ],
    ],
    'hearthfold-dungeon'
  ),
  Object.freeze({
    id: HEARTHFOLD_DUNGEON_WALL,
    source: 'HF_Dun_Wall_Straight_01',
    path: 'assets/protected/hearthfold-dungeon-wall.ttasset',
    kind: 'wall-surface',
    category: 'prop',
    biomes: Object.freeze(['dungeon']),
    generatedBiomes: Object.freeze(['dungeon']),
    unitScale: 0.5,
    generatedOnly: true,
    sourcePack: 'hearthfold-dungeon',
  }),
  Object.freeze({
    id: HEARTHFOLD_DUNGEON_TORCH,
    source: 'HF_Dun_Torch_Standing_01',
    path: 'assets/protected/hearthfold-dungeon-torch.ttasset',
    kind: 'light',
    category: 'prop',
    biomes: Object.freeze(Object.keys(HEARTHFOLD_INTERIOR_WALLS)),
    generatedBiomes: Object.freeze(Object.keys(HEARTHFOLD_INTERIOR_WALLS)),
    targetHeight: 0.9,
    generatedOnly: true,
    sourcePack: 'hearthfold-dungeon',
  }),
  ...[
    {
      id: 'hearthfold-dungeon-floor',
      source: 'HF_Dun_Floor_Flagstone_01',
      path: 'assets/protected/hearthfold-dungeon-floor.ttasset',
    },
  ].flatMap((asset) => {
    const tile = {
      ...asset,
      kind: 'surface',
      category: 'rock',
      biomes: Object.freeze(['dungeon']),
      generatedBiomes: Object.freeze(['dungeon']),
      unitScale: 0.5,
      groundPivot: true,
      flattenGround: true,
      surfaceOffset: 0.002,
      generatedOnly: true,
      sourcePack: 'hearthfold-dungeon',
    };
    return [
      Object.freeze(tile),
      ...[
        ['nw', -1, -1],
        ['ne', 1, -1],
        ['sw', -1, 1],
        ['se', 1, 1],
      ].map(([quadrant, x, z]) =>
        Object.freeze({
          ...tile,
          id: `${asset.id}-${quadrant}`,
          protectedAssetId: asset.id,
          geometrySource: asset.id,
          meshClip: Object.freeze({ x, z }),
        })
      ),
    ];
  }),
  ...[
    [
      HEARTHFOLD_BUILDING_WALLS.town,
      'HF_Mod_Wall_Plaster_2m_01',
      'assets/protected/hearthfold-mod-wall-plaster.ttasset',
      ['town', 'ruinedTown'],
    ],
    [
      HEARTHFOLD_BUILDING_WALLS.city,
      'HF_Mod_Wall_Brick_2m_01',
      'assets/protected/hearthfold-mod-wall-brick.ttasset',
      ['city', 'ruinedUrban'],
    ],
    [
      HEARTHFOLD_BUILDING_WALLS.castle,
      'HF_Mod_Wall_Stone_2m_01',
      'assets/protected/hearthfold-mod-wall-stone.ttasset',
      ['castle', 'cliffsideCastle', 'mountainCastle', 'ruinedCastle'],
    ],
  ].map(([id, source, path, biomes]) =>
    Object.freeze({
      id,
      source,
      path,
      kind: 'wall-surface',
      category: 'prop',
      biomes: Object.freeze([...biomes]),
      generatedBiomes: Object.freeze([...biomes]),
      unitScale: 0.5,
      generatedOnly: true,
      sourcePack: 'hearthfold-modular-building',
    })
  ),
  ...[
    [
      HEARTHFOLD_BUILDING_ROOFS.town,
      'HF_Mod_Roof_Thatch_Slope_Eave_2m_01',
      'assets/protected/hearthfold-mod-roof-thatch.ttasset',
      ['town'],
    ],
    [
      HEARTHFOLD_BUILDING_ROOFS.city,
      'HF_Mod_Roof_Tile_Slope_Eave_2m_01',
      'assets/protected/hearthfold-mod-roof-tile.ttasset',
      ['city', 'castle', 'cliffsideCastle', 'mountainCastle'],
    ],
  ].map(([id, source, path, biomes]) =>
    Object.freeze({
      id,
      source,
      path,
      kind: 'roof-surface',
      category: 'prop',
      biomes: Object.freeze([...biomes]),
      generatedBiomes: Object.freeze([...biomes]),
      unitScale: 0.5,
      generatedOnly: true,
      sourcePack: 'hearthfold-modular-building',
    })
  ),
  ...[
    [
      HEARTHFOLD_COTTAGE_KIT.wall,
      'HF_Mod_Wall_Timber_SquarePanel_2m_01',
      'assets/protected/hearthfold-cottage-wall.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.doorWall,
      'HF_Mod_Wall_Timber_Door_2m_01',
      'assets/protected/hearthfold-cottage-door-wall.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.windowWall,
      'HF_Mod_Wall_Timber_Window_2m_01',
      'assets/protected/hearthfold-cottage-window-wall.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.corner,
      'HF_Mod_Wall_Timber_Corner_Post_01',
      'assets/protected/hearthfold-cottage-corner.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.gable,
      'HF_Mod_Wall_Timber_Gable_6m_01',
      'assets/protected/hearthfold-cottage-gable.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.foundation,
      'HF_Mod_Found_Stone_2m_01',
      'assets/protected/hearthfold-cottage-foundation.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.foundationCorner,
      'HF_Mod_Found_Stone_Corner_01',
      'assets/protected/hearthfold-cottage-foundation-corner.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.floor,
      'HF_Mod_Floor_Storey_Timber_2x2_01',
      'assets/protected/hearthfold-cottage-floor.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.roofEave,
      'HF_Mod_Roof_Thatch_Slope_Eave_2m_01',
      'assets/protected/hearthfold-mod-roof-thatch.ttasset',
      'hearthfold-mod-roof-thatch',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.roofMid,
      'HF_Mod_Roof_Thatch_Slope_Mid_2m_01',
      'assets/protected/hearthfold-cottage-roof-mid.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.roofRidge,
      'HF_Mod_Roof_Thatch_Ridge_2m_01',
      'assets/protected/hearthfold-cottage-roof-ridge.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.roofVergeEave,
      'HF_Mod_Roof_Thatch_Verge_Eave_01',
      'assets/protected/hearthfold-cottage-roof-verge-eave.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.roofVergeMid,
      'HF_Mod_Roof_Thatch_Verge_Mid_01',
      'assets/protected/hearthfold-cottage-roof-verge-mid.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.chimneyBase,
      'HF_Mod_Chimney_Stone_Base_3m_01',
      'assets/protected/hearthfold-cottage-chimney-base.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.chimneyStack,
      'HF_Mod_Chimney_Stone_Stack_1m_01',
      'assets/protected/hearthfold-cottage-chimney-stack.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.chimneyCap,
      'HF_Mod_Chimney_Stone_Cap_01',
      'assets/protected/hearthfold-cottage-chimney-cap.ttasset',
    ],
    [
      HEARTHFOLD_LOG_HOME_KIT.wall,
      'HF_Mod_Wall_Log_2m_01',
      'assets/protected/hearthfold-log-home-wall.ttasset',
    ],
    [
      HEARTHFOLD_LOG_HOME_KIT.doorWall,
      'HF_Mod_Wall_Log_Door_2m_01',
      'assets/protected/hearthfold-log-home-door-wall.ttasset',
    ],
    [
      HEARTHFOLD_LOG_HOME_KIT.windowWall,
      'HF_Mod_Wall_Log_Window_2m_01',
      'assets/protected/hearthfold-log-home-window-wall.ttasset',
    ],
    [
      HEARTHFOLD_LOG_HOME_KIT.corner,
      'HF_Mod_Wall_Log_Corner_Notched_01',
      'assets/protected/hearthfold-log-home-corner.ttasset',
    ],
    [
      HEARTHFOLD_LOG_HOME_KIT.gable,
      'HF_Mod_Wall_Log_Gable_4m_01',
      'assets/protected/hearthfold-log-home-gable.ttasset',
    ],
    [
      HEARTHFOLD_LOG_HOME_KIT.roofEave,
      'HF_Mod_Roof_Slate_Slope_Eave_2m_01',
      'assets/protected/hearthfold-log-home-slate-eave.ttasset',
    ],
    [
      HEARTHFOLD_LOG_HOME_KIT.roofRidge,
      'HF_Mod_Roof_Slate_Ridge_2m_01',
      'assets/protected/hearthfold-log-home-slate-ridge.ttasset',
    ],
    [
      HEARTHFOLD_LOG_HOME_KIT.roofVergeEave,
      'HF_Mod_Roof_Slate_Verge_Eave_01',
      'assets/protected/hearthfold-log-home-slate-verge.ttasset',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.wall,
      'HF_Mod_Wall_Plaster_2m_01',
      'assets/protected/hearthfold-mod-wall-plaster.ttasset',
      'hearthfold-mod-wall-plaster',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.doorWall,
      'HF_Mod_Wall_Plaster_Door_2m_01',
      'assets/protected/hearthfold-village-shop-door-wall.ttasset',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.windowWall,
      'HF_Mod_Wall_Plaster_Window_2m_01',
      'assets/protected/hearthfold-village-shop-window-wall.ttasset',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.shopfront,
      'HF_Mod_Window_Shopfront_2m_01',
      'assets/protected/hearthfold-village-shop-shopfront.ttasset',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.corner,
      'HF_Mod_Wall_Plaster_Corner_Round_01',
      'assets/protected/hearthfold-village-shop-corner.ttasset',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.gable,
      'HF_Mod_Wall_Plaster_Gable_4m_01',
      'assets/protected/hearthfold-village-shop-gable.ttasset',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.roofEave,
      'HF_Mod_Roof_Tile_Slope_Eave_2m_01',
      'assets/protected/hearthfold-mod-roof-tile.ttasset',
      'hearthfold-mod-roof-tile',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.roofRidge,
      'HF_Mod_Roof_Tile_Ridge_2m_01',
      'assets/protected/hearthfold-village-shop-tile-ridge.ttasset',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.roofVergeEave,
      'HF_Mod_Roof_Tile_Verge_Eave_01',
      'assets/protected/hearthfold-village-shop-tile-verge.ttasset',
    ],
    [
      HEARTHFOLD_TOWNHOUSE_KIT.wall,
      'HF_Mod_Wall_Brick_2m_01',
      'assets/protected/hearthfold-mod-wall-brick.ttasset',
      'hearthfold-mod-wall-brick',
    ],
    [
      HEARTHFOLD_TOWNHOUSE_KIT.doorWall,
      'HF_Mod_Wall_Brick_Door_2m_01',
      'assets/protected/hearthfold-townhouse-brick-door-wall.ttasset',
    ],
    [
      HEARTHFOLD_TOWNHOUSE_KIT.windowWall,
      'HF_Mod_Wall_Brick_Window_2m_01',
      'assets/protected/hearthfold-townhouse-brick-window-wall.ttasset',
    ],
    [
      HEARTHFOLD_TOWNHOUSE_KIT.corner,
      'HF_Mod_Wall_Brick_Corner_Quoin_01',
      'assets/protected/hearthfold-townhouse-brick-corner.ttasset',
    ],
    [
      HEARTHFOLD_TOWNHOUSE_KIT.roofMid,
      'HF_Mod_Roof_Tile_Slope_Mid_2m_01',
      'assets/protected/hearthfold-townhouse-tile-mid.ttasset',
    ],
    [
      HEARTHFOLD_TOWNHOUSE_KIT.roofVergeMid,
      'HF_Mod_Roof_Tile_Verge_Mid_01',
      'assets/protected/hearthfold-townhouse-tile-verge-mid.ttasset',
    ],
    [
      HEARTHFOLD_TOWNHOUSE_KIT.storeyBeam,
      'HF_Mod_Trim_StoreyBeam_2m_01',
      'assets/protected/hearthfold-townhouse-storey-beam.ttasset',
    ],
    [
      HEARTHFOLD_CARPENTER_KIT.barnWall,
      'HF_Mod_Wall_Timber_DoorBarn_4m_01',
      'assets/protected/hearthfold-carpenter-barn-wall.ttasset',
    ],
    [
      HEARTHFOLD_CARPENTER_KIT.gable,
      'HF_Mod_Wall_Timber_Gable_4m_01',
      'assets/protected/hearthfold-carpenter-timber-gable.ttasset',
    ],
    [
      HEARTHFOLD_COOPER_KIT.hip,
      'HF_Mod_Roof_Slate_Hip_Corner_01',
      'assets/protected/hearthfold-cooper-slate-hip.ttasset',
    ],
    [
      HEARTHFOLD_WEAVER_KIT.roofMid,
      'HF_Mod_Roof_Slate_Slope_Mid_2m_01',
      'assets/protected/hearthfold-weaver-slate-mid.ttasset',
    ],
    [
      HEARTHFOLD_WEAVER_KIT.roofVergeMid,
      'HF_Mod_Roof_Slate_Verge_Mid_01',
      'assets/protected/hearthfold-weaver-slate-verge-mid.ttasset',
    ],
    [
      HEARTHFOLD_TAILOR_KIT.hip,
      'HF_Mod_Roof_Tile_Hip_Corner_01',
      'assets/protected/hearthfold-tailor-tile-hip.ttasset',
    ],
    [
      HEARTHFOLD_HERBALIST_KIT.gable,
      'HF_Mod_Wall_Stone_Gable_4m_01',
      'assets/protected/hearthfold-herbalist-stone-gable.ttasset',
    ],
    [
      HEARTHFOLD_HERBALIST_KIT.wall,
      'HF_Mod_Wall_Stone_2m_01',
      'assets/protected/hearthfold-mod-wall-stone.ttasset',
      'hearthfold-mod-wall-stone',
    ],
    [
      HEARTHFOLD_HERBALIST_KIT.doorWall,
      'HF_Mod_Wall_Stone_Door_2m_01',
      'assets/protected/hearthfold-herbalist-stone-door-wall.ttasset',
    ],
    [
      HEARTHFOLD_HERBALIST_KIT.windowWall,
      'HF_Mod_Wall_Stone_Window_2m_01',
      'assets/protected/hearthfold-herbalist-stone-window-wall.ttasset',
    ],
    [
      HEARTHFOLD_HERBALIST_KIT.corner,
      'HF_Mod_Wall_Stone_Corner_Quoin_01',
      'assets/protected/hearthfold-herbalist-stone-corner.ttasset',
    ],
    [
      HEARTHFOLD_INN_KIT.jettyBeam,
      'HF_Mod_Jetty_Beam_2m_01',
      'assets/protected/hearthfold-inn-jetty-beam.ttasset',
    ],
    [
      HEARTHFOLD_INN_KIT.jettyCorner,
      'HF_Mod_Jetty_Corner_01',
      'assets/protected/hearthfold-inn-jetty-corner.ttasset',
    ],
    [
      HEARTHFOLD_TAVERN_KIT.valley,
      'HF_Mod_Roof_Tile_Valley_Corner_01',
      'assets/protected/hearthfold-tavern-tile-valley.ttasset',
    ],
    [
      HEARTHFOLD_BARN_KIT.wall,
      'HF_Mod_Wall_Timber_CloseStud_2m_01',
      'assets/protected/hearthfold-barn-stud-wall.ttasset',
    ],
  ].map(([id, source, path, protectedAssetId]) =>
    Object.freeze({
      id,
      source,
      path,
      ...(protectedAssetId ? { protectedAssetId } : {}),
      ...(id === HEARTHFOLD_COTTAGE_KIT.floor ? { groundOverlay: true } : {}),
      kind: 'construction-piece',
      category: 'prop',
      biomes: Object.freeze(['town']),
      generatedBiomes: Object.freeze(['town']),
      unitScale: 0.5,
      groundPivot: true,
      generatedOnly: true,
      sourcePack: 'hearthfold-modular-building',
    })
  ),
  Object.freeze({
    id: HEARTHFOLD_TOWNHOUSE_KIT.stairs,
    source: 'HF_Fur_Stairs_Interior_Straight_01',
    path: 'assets/protected/hearthfold-townhouse-straight-stairs.ttasset',
    kind: 'construction-piece',
    category: 'prop',
    biomes: Object.freeze(['town']),
    generatedBiomes: Object.freeze(['town']),
    unitScale: 0.5,
    groundPivot: true,
    generatedOnly: true,
    sourcePack: 'hearthfold-furniture-interior',
  }),
  ...[
    {
      id: HEARTHFOLD_SMITHY_KIT.source,
      source: 'HF_Vil_Building_Blacksmith_01',
      path: 'assets/protected/hearthfold-smithy-source.ttasset',
    },
    {
      id: HEARTHFOLD_SMITHY_KIT.base,
      source: 'HF_Vil_Building_Blacksmith_01',
      path: 'assets/protected/hearthfold-smithy-source.ttasset',
      protectedAssetId: HEARTHFOLD_SMITHY_KIT.source,
      geometrySource: HEARTHFOLD_SMITHY_KIT.source,
      meshClipY: Object.freeze({ side: 'below', height: 1.35 }),
    },
    {
      id: HEARTHFOLD_SMITHY_KIT.roof,
      source: 'HF_Vil_Building_Blacksmith_01',
      path: 'assets/protected/hearthfold-smithy-source.ttasset',
      protectedAssetId: HEARTHFOLD_SMITHY_KIT.source,
      geometrySource: HEARTHFOLD_SMITHY_KIT.source,
      meshClipY: Object.freeze({ side: 'above', height: 1.35 }),
    },
  ].map((asset) =>
    Object.freeze({
      ...asset,
      kind: 'construction-piece',
      category: 'prop',
      biomes: Object.freeze(['town']),
      generatedBiomes: Object.freeze(['town']),
      unitScale: 0.5,
      groundPivot: true,
      generatedOnly: true,
      sourcePack: 'hearthfold-village',
    })
  ),
  ...[
    [
      HEARTHFOLD_CHAPEL_KIT.wall,
      'HF_Tmp_Chapel_Wall_Plain_01',
      'assets/protected/hearthfold-chapel-wall.ttasset',
    ],
    [
      HEARTHFOLD_CHAPEL_KIT.doorWall,
      'HF_Tmp_Chapel_Wall_Door_01',
      'assets/protected/hearthfold-chapel-door-frame.ttasset',
    ],
    [
      HEARTHFOLD_CHAPEL_KIT.windowWall,
      'HF_Tmp_Chapel_Wall_Window_01',
      'assets/protected/hearthfold-chapel-window-wall.ttasset',
    ],
    [
      HEARTHFOLD_CHAPEL_KIT.corner,
      'HF_Tmp_Chapel_Corner_Buttress_01',
      'assets/protected/hearthfold-chapel-buttress.ttasset',
    ],
    [
      HEARTHFOLD_CHAPEL_KIT.gableSource,
      'HF_Tmp_Chapel_Gable_Rose_01',
      'assets/protected/hearthfold-chapel-rose-gable.ttasset',
    ],
    [
      HEARTHFOLD_CHAPEL_KIT.roof,
      'HF_Tmp_Chapel_Roof_Slate_01',
      'assets/protected/hearthfold-chapel-slate-roof.ttasset',
    ],
    [
      HEARTHFOLD_CHAPEL_KIT.floor,
      'HF_Tmp_Chapel_Floor_Nave_01',
      'assets/protected/hearthfold-chapel-nave-floor.ttasset',
    ],
    [
      HEARTHFOLD_CHAPEL_KIT.steps,
      'HF_Tmp_Chapel_Steps_Entrance_01',
      'assets/protected/hearthfold-chapel-entrance-steps.ttasset',
    ],
  ].map(([id, source, path]) =>
    Object.freeze({
      id,
      source,
      path,
      kind: 'construction-piece',
      category: 'prop',
      biomes: Object.freeze(['town']),
      generatedBiomes: Object.freeze(['town']),
      unitScale: 0.5,
      groundPivot: true,
      generatedOnly: true,
      ...(id === HEARTHFOLD_CHAPEL_KIT.corner
        ? {
            // Postprocessed units isolate the corner post from the diagonal mossy buttress.
            meshComponentBounds: Object.freeze({
              minX: -0.42,
              maxX: 0.24,
              minZ: -0.24,
              maxZ: 0.42,
            }),
          }
        : {}),
      sourcePack: 'hearthfold-temple-graveyard',
    })
  ),
  ...[
    { id: HEARTHFOLD_CHAPEL_KIT.gableWall, side: 'below' },
    { id: HEARTHFOLD_CHAPEL_KIT.gableRoof, side: 'above' },
  ].map(({ id, side }) =>
    Object.freeze({
      id,
      source: 'HF_Tmp_Chapel_Gable_Rose_01',
      path: 'assets/protected/hearthfold-chapel-rose-gable.ttasset',
      protectedAssetId: HEARTHFOLD_CHAPEL_KIT.gableSource,
      geometrySource: HEARTHFOLD_CHAPEL_KIT.gableSource,
      meshClipY: Object.freeze({ side, height: 2.5 }),
      kind: 'construction-piece',
      category: 'prop',
      biomes: Object.freeze(['town']),
      generatedBiomes: Object.freeze(['town']),
      unitScale: 0.5,
      groundPivot: true,
      generatedOnly: true,
      sourcePack: 'hearthfold-temple-graveyard',
    })
  ),
  Object.freeze({
    id: HEARTHFOLD_CHAPEL_KIT.roseWindow,
    source: 'HF_Tmp_Chapel_Gable_Rose_01',
    path: 'assets/protected/hearthfold-chapel-rose-gable.ttasset',
    protectedAssetId: HEARTHFOLD_CHAPEL_KIT.gableSource,
    geometrySource: HEARTHFOLD_CHAPEL_KIT.gableSource,
    meshComponentBounds: Object.freeze({
      minX: -0.725,
      maxX: 0.725,
      minY: 2.8,
      maxY: 4.25,
      minZ: -0.007,
      maxZ: 0.252,
    }),
    meshOffsetY: -3.525,
    meshOffsetZ: -0.19,
    meshScaleZ: 0.18,
    kind: 'construction-piece',
    category: 'prop',
    biomes: Object.freeze(['castle']),
    generatedBiomes: Object.freeze(['castle']),
    unitScale: 0.5,
    groundPivot: true,
    generatedOnly: true,
    sourcePack: 'hearthfold-temple-graveyard',
  }),
  Object.freeze({
    id: HEARTHFOLD_CHAPEL_KIT.interiorWindow,
    source: 'HF_Tmp_Chapel_Wall_Window_01',
    path: 'assets/protected/hearthfold-chapel-window-wall.ttasset',
    protectedAssetId: HEARTHFOLD_CHAPEL_KIT.windowWall,
    geometrySource: HEARTHFOLD_CHAPEL_KIT.windowWall,
    meshOffsetZ: -0.0105,
    meshRotationY: Math.PI,
    meshScaleZ: 0.5,
    windowFrameBoundsFeet: windowFrameBoundsFeet(
      [-0.5550000072, 0, -0.128249988],
      [0.5550000072, 2.3399999142, 0.1140000001]
    ),
    meshComponentBounds: Object.freeze({
      minX: -0.56,
      maxX: 0.56,
      minZ: -0.22,
      maxZ: 0.27,
    }),
    kind: 'construction-piece',
    category: 'prop',
    biomes: Object.freeze(['town']),
    generatedBiomes: Object.freeze(['town']),
    unitScale: 0.5,
    groundPivot: true,
    generatedOnly: true,
    sourcePack: 'hearthfold-temple-graveyard',
  }),
  Object.freeze({
    id: HEARTHFOLD_CHAPEL_KIT.interiorFloor,
    source: 'HF_Tmp_Chapel_Floor_Nave_01',
    path: 'assets/protected/hearthfold-chapel-nave-floor.ttasset',
    protectedAssetId: HEARTHFOLD_CHAPEL_KIT.floor,
    geometrySource: HEARTHFOLD_CHAPEL_KIT.floor,
    meshComponentBounds: Object.freeze({
      minX: -0.995,
      maxX: 0.995,
      minZ: -0.995,
      maxZ: 0.995,
    }),
    flattenGround: true,
    flattenTopFacesOnly: true,
    kind: 'construction-piece',
    category: 'prop',
    biomes: Object.freeze(['town']),
    generatedBiomes: Object.freeze(['town']),
    unitScale: 0.5,
    groundPivot: true,
    generatedOnly: true,
    sourcePack: 'hearthfold-temple-graveyard',
  }),
  Object.freeze({
    id: HEARTHFOLD_SMITHY_KIT.quench,
    source: 'HF_Cft_QuenchTrough_Stone_01',
    path: 'assets/protected/hearthfold-smithy-quench-trough.ttasset',
    kind: 'construction-piece',
    category: 'prop',
    biomes: Object.freeze(['town']),
    generatedBiomes: Object.freeze(['town']),
    unitScale: 0.5,
    groundPivot: true,
    generatedOnly: true,
    sourcePack: 'hearthfold-crafting-stations',
  }),
  Object.freeze({
    id: HEARTHFOLD_BAKERY_KIT.sign,
    source: 'HF_Mkt_Sign_Hanging_Loaf_01',
    path: 'assets/protected/hearthfold-bakery-sign.ttasset',
    kind: 'construction-piece',
    category: 'prop',
    biomes: Object.freeze(['town']),
    generatedBiomes: Object.freeze(['town']),
    unitScale: 0.5,
    groundPivot: true,
    generatedOnly: true,
    sourcePack: 'hearthfold-market',
  }),
  Object.freeze({
    id: HEARTHFOLD_HERBALIST_KIT.sign,
    source: 'HF_Mkt_Sign_Hanging_Bottle_03',
    path: 'assets/protected/hearthfold-herbalist-sign.ttasset',
    kind: 'construction-piece',
    category: 'prop',
    biomes: Object.freeze(['town']),
    generatedBiomes: Object.freeze(['town']),
    unitScale: 0.5,
    groundPivot: true,
    generatedOnly: true,
    sourcePack: 'hearthfold-market',
  }),
  ...[
    [
      HEARTHFOLD_DECOR_KIT.flour,
      'HF_Fur_Sack_Flour_01',
      'assets/protected/hearthfold-decor-flour-sack.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_DECOR_KIT.shelf,
      'HF_Fur_Shelf_Wall_01',
      'assets/protected/hearthfold-decor-wall-shelf.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_DECOR_KIT.jars,
      'HF_Fur_Jars_Shelf_01',
      'assets/protected/hearthfold-decor-jars-shelf.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_DECOR_KIT.bottles,
      'HF_Fur_Bottles_Wine_01',
      'assets/protected/hearthfold-decor-wine-bottles.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_DECOR_KIT.bread,
      'HF_Fur_Bread_Board_01',
      'assets/protected/hearthfold-decor-bread-board.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_DECOR_KIT.candles,
      'HF_Fur_Candle_Set_Table_Trio_01',
      'assets/protected/hearthfold-decor-table-candles.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_DECOR_KIT.bowls,
      'HF_Fur_Bowls_Set_01',
      'assets/protected/hearthfold-decor-bowls.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_DECOR_KIT.sofa,
      'HF_Fur_Sofa_Cottage_01',
      'assets/protected/hearthfold-decor-cottage-sofa.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_DECOR_KIT.plant,
      'HF_Fur_Plant_Pot_Hanging_01',
      'assets/protected/hearthfold-decor-hanging-plant.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_DECOR_KIT.potions,
      'HF_Mkt_PotionRack_Wood_01',
      'assets/protected/hearthfold-decor-potion-rack.ttasset',
      'hearthfold-market',
    ],
    [
      HEARTHFOLD_DECOR_KIT.grapes,
      'HF_Mkt_Crate_Grapes_01',
      'assets/protected/hearthfold-decor-grape-crate.ttasset',
      'hearthfold-market',
    ],
    [
      HEARTHFOLD_DECOR_KIT.pears,
      'HF_Mkt_Crate_Pears_01',
      'assets/protected/hearthfold-decor-pear-crate.ttasset',
      'hearthfold-market',
    ],
    [
      HEARTHFOLD_DECOR_KIT.spices,
      'HF_Mkt_Spice_Sacks_01',
      'assets/protected/hearthfold-decor-spice-sacks.ttasset',
      'hearthfold-market',
    ],
    [
      HEARTHFOLD_DECOR_KIT.warpingBoard,
      'HF_Cft_WarpingBoard_Wall_01',
      'assets/protected/hearthfold-decor-warping-board.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_DECOR_KIT.shears,
      'HF_Cft_Shears_Tailor_01',
      'assets/protected/hearthfold-decor-tailor-shears.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_DECOR_KIT.smithRack,
      'HF_Cft_ToolRack_Wall_Smith_01',
      'assets/protected/hearthfold-decor-smith-tool-rack.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_DECOR_KIT.coal,
      'HF_Cft_CoalBin_Charcoal_01',
      'assets/protected/hearthfold-decor-coal-bin.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_DECOR_KIT.offering,
      'HF_Tmp_Offering_Table_01',
      'assets/protected/hearthfold-decor-offering-table.ttasset',
      'hearthfold-temple-graveyard',
    ],
    [
      HEARTHFOLD_BAKERY_KIT.oven,
      'HF_Cft_BakeOven_Dome_01',
      'assets/protected/hearthfold-bakery-oven.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_CARPENTER_KIT.workbench,
      'HF_Cft_Workbench_Carpentry_01',
      'assets/protected/hearthfold-carpenter-workbench.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_CARPENTER_KIT.lumber,
      'HF_Cft_LumberStack_Seasoning_01',
      'assets/protected/hearthfold-carpenter-lumber-stack.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_CARPENTER_KIT.sawhorse,
      'HF_Cft_Sawhorse_Log_01',
      'assets/protected/hearthfold-carpenter-sawhorse.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_CARPENTER_KIT.rack,
      'HF_Cft_ToolRack_Wall_Carpentry_01',
      'assets/protected/hearthfold-carpenter-tool-rack.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_COOPER_KIT.bench,
      'HF_Cft_Cooper_Bench_Barrel_01',
      'assets/protected/hearthfold-cooper-bench.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_COOPER_KIT.horse,
      'HF_Cft_ShavingHorse_01',
      'assets/protected/hearthfold-cooper-shaving-horse.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_BAKERY_KIT.bread,
      'HF_Mkt_Bread_Pile_01',
      'assets/protected/hearthfold-bakery-bread.ttasset',
      'hearthfold-market',
    ],
    [
      HEARTHFOLD_BAKERY_KIT.grain,
      'HF_Mkt_Grain_Sack_Open_01',
      'assets/protected/hearthfold-bakery-grain.ttasset',
      'hearthfold-market',
    ],
    [
      HEARTHFOLD_COOPER_KIT.barrels,
      'HF_Mkt_Barrel_Stack_Three_01',
      'assets/protected/hearthfold-cooper-barrels.ttasset',
      'hearthfold-market',
    ],
    [
      HEARTHFOLD_WEAVER_KIT.loom,
      'HF_Cft_Loom_Floor_01',
      'assets/protected/hearthfold-weaver-loom.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_WEAVER_KIT.wheel,
      'HF_Cft_SpinningWheel_Saxony_01',
      'assets/protected/hearthfold-weaver-spinning-wheel.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_WEAVER_KIT.yarn,
      'HF_Fur_Basket_Yarn_Knitting_01',
      'assets/protected/hearthfold-weaver-yarn-basket.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_WEAVER_KIT.clothesline,
      'HF_Vil_Clothesline_Posts_01',
      'assets/protected/hearthfold-weaver-clothesline.ttasset',
      'hearthfold-village',
    ],
    [
      HEARTHFOLD_TAILOR_KIT.table,
      'HF_Cft_Tailor_Table_01',
      'assets/protected/hearthfold-tailor-table.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_TAILOR_KIT.cloth,
      'HF_Mkt_ClothBolts_Crate_01',
      'assets/protected/hearthfold-tailor-cloth-crate.ttasset',
      'hearthfold-market',
    ],
    [
      HEARTHFOLD_HERBALIST_KIT.dryingRack,
      'HF_Cft_Herb_DryingRack_Hanging_01',
      'assets/protected/hearthfold-herbalist-drying-rack.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_HERBALIST_KIT.distiller,
      'HF_Cft_Alembic_Distiller_01',
      'assets/protected/hearthfold-herbalist-distiller.ttasset',
      'hearthfold-crafting-stations',
    ],
    [
      HEARTHFOLD_HERBALIST_KIT.lavender,
      'HF_Nat_Flower_Lavender_01',
      'assets/protected/hearthfold-herbalist-lavender.ttasset',
      'hearthfold-nature-environment',
    ],
    [
      HEARTHFOLD_HEALER_KIT.cabinet,
      'HF_Fur_Cabinet_Glass_01',
      'assets/protected/hearthfold-healer-glass-cabinet.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_HEALER_KIT.basin,
      'HF_Fur_Sink_Stone_01',
      'assets/protected/hearthfold-healer-stone-basin.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_TAVERN_KIT.stool,
      'HF_Fur_Stool_Bar_01',
      'assets/protected/hearthfold-tavern-bar-stool.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_TAVERN_KIT.mugs,
      'HF_Fur_Mugs_Set_01',
      'assets/protected/hearthfold-tavern-mugs.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_TAVERN_KIT.chandelier,
      'HF_Fur_Chandelier_Wood_Wheel_01',
      'assets/protected/hearthfold-tavern-chandelier.ttasset',
      'hearthfold-furniture-interior',
    ],
    [
      HEARTHFOLD_MERCHANT_KIT.apples,
      'HF_Mkt_Crate_Apples_01',
      'assets/protected/hearthfold-merchant-apples.ttasset',
      'hearthfold-market',
    ],
    [
      HEARTHFOLD_MERCHANT_KIT.scales,
      'HF_Mkt_ScaleBalance_Brass_01',
      'assets/protected/hearthfold-merchant-scales.ttasset',
      'hearthfold-market',
    ],
    [
      HEARTHFOLD_BARN_KIT.hay,
      'HF_Vil_Haystack_Bale_02',
      'assets/protected/hearthfold-barn-hay-bale.ttasset',
      'hearthfold-village',
    ],
    [
      HEARTHFOLD_BARN_KIT.straw,
      'HF_Vil_Crate_Straw_02',
      'assets/protected/hearthfold-barn-straw-crate.ttasset',
      'hearthfold-village',
    ],
    [
      HEARTHFOLD_BARN_KIT.wheat,
      'HF_Vil_WheatBundle_Sheaf_01',
      'assets/protected/hearthfold-barn-wheat-sheaf.ttasset',
      'hearthfold-village',
    ],
    [
      HEARTHFOLD_CHAPEL_KIT.altar,
      'HF_Tmp_Altar_Holy_01',
      'assets/protected/hearthfold-chapel-altar.ttasset',
      'hearthfold-temple-graveyard',
    ],
    [
      HEARTHFOLD_CHAPEL_KIT.pew,
      'HF_Tmp_Pew_Short_01',
      'assets/protected/hearthfold-chapel-pew.ttasset',
      'hearthfold-temple-graveyard',
    ],
    [
      HEARTHFOLD_CHAPEL_KIT.candles,
      'HF_Tmp_Candle_Rack_Votive_01',
      'assets/protected/hearthfold-chapel-votive-rack.ttasset',
      'hearthfold-temple-graveyard',
    ],
  ].map(([id, source, path, sourcePack]) =>
    Object.freeze({
      id,
      source,
      path,
      kind: 'furniture',
      category: 'prop',
      biomes: Object.freeze(['town']),
      generatedBiomes: Object.freeze(['town']),
      unitScale: 0.5,
      groundPivot: true,
      generatedOnly: true,
      sourcePack,
    })
  ),
  ...[
    [
      HEARTHFOLD_COTTAGE_KIT.bed,
      'HF_Fur_Bed_Single_01',
      'assets/protected/hearthfold-cottage-bed.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.table,
      'HF_Fur_Table_Kitchen_01',
      'assets/protected/hearthfold-cottage-table.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.chair,
      'HF_Fur_Chair_LadderBack_01',
      'assets/protected/hearthfold-cottage-chair.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.bookshelf,
      'HF_Fur_Bookshelf_Full_01',
      'assets/protected/hearthfold-cottage-bookshelf.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.hearth,
      'HF_Fur_Hearth_Stone_01',
      'assets/protected/hearthfold-cottage-hearth.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.rug,
      'HF_Fur_Rug_Braided_Round_01',
      'assets/protected/hearthfold-cottage-rug.ttasset',
    ],
    [
      HEARTHFOLD_COTTAGE_KIT.wovenRug,
      'HF_Fur_Rug_Woven_Border_01',
      'assets/protected/hearthfold-cottage-woven-rug.ttasset',
    ],
    [
      HEARTHFOLD_LOG_HOME_KIT.stove,
      'HF_Fur_Stove_Iron_01',
      'assets/protected/hearthfold-log-home-stove.ttasset',
    ],
    [
      HEARTHFOLD_LOG_HOME_KIT.table,
      'HF_Fur_Table_Round_01',
      'assets/protected/hearthfold-log-home-round-table.ttasset',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.counter,
      'HF_Fur_Table_Trestle_01',
      'assets/protected/hearthfold-village-shop-counter.ttasset',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.shelves,
      'HF_Fur_Bookshelf_Jars_02',
      'assets/protected/hearthfold-village-shop-shelves.ttasset',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.crate,
      'HF_Fur_Crate_Storage_01',
      'assets/protected/hearthfold-village-shop-crate.ttasset',
    ],
    [
      HEARTHFOLD_VILLAGE_SHOP_KIT.barrel,
      'HF_Fur_Barrel_Pantry_01',
      'assets/protected/hearthfold-village-shop-barrel.ttasset',
    ],
    [
      HEARTHFOLD_TOWNHOUSE_KIT.bed,
      'HF_Fur_Bed_Double_01',
      'assets/protected/hearthfold-townhouse-double-bed.ttasset',
    ],
    [
      HEARTHFOLD_TOWNHOUSE_KIT.desk,
      'HF_Fur_Desk_Writing_01',
      'assets/protected/hearthfold-townhouse-writing-desk.ttasset',
    ],
    [
      HEARTHFOLD_TOWNHOUSE_KIT.wardrobe,
      'HF_Fur_Wardrobe_Carved_01',
      'assets/protected/hearthfold-townhouse-wardrobe.ttasset',
    ],
    [
      HEARTHFOLD_TOWNHOUSE_KIT.bench,
      'HF_Fur_Bench_Settle_01',
      'assets/protected/hearthfold-townhouse-settle.ttasset',
    ],
    [
      HEARTHFOLD_INN_KIT.bunkBed,
      'HF_Fur_Bed_Bunk_01',
      'assets/protected/hearthfold-inn-bunk-bed.ttasset',
    ],
    [
      HEARTHFOLD_INN_KIT.nightstand,
      'HF_Fur_Nightstand_Drawer_01',
      'assets/protected/hearthfold-inn-nightstand.ttasset',
    ],
    [
      HEARTHFOLD_INN_KIT.blanketChest,
      'HF_Fur_Chest_Blanket_01',
      'assets/protected/hearthfold-inn-blanket-chest.ttasset',
    ],
    [
      HEARTHFOLD_INN_KIT.paddedChair,
      'HF_Fur_Chair_Padded_01',
      'assets/protected/hearthfold-inn-padded-chair.ttasset',
    ],
    [
      HEARTHFOLD_INN_KIT.doorFrame,
      'HF_Fur_Door_Interior_Plank_01',
      'assets/protected/hearthfold-inn-door-frame.ttasset',
    ],
    [
      HEARTHFOLD_TAVERN_KIT.interiorWindow,
      'HF_Fur_Window_Interior_Sill_01',
      'assets/protected/hearthfold-tavern-interior-window.ttasset',
    ],
  ].flatMap(([id, source, path]) => {
    const asset = Object.freeze({
      id,
      source,
      path,
      kind: 'furniture',
      category: 'prop',
      biomes: Object.freeze(['town']),
      generatedBiomes: Object.freeze(['town']),
      unitScale: 0.5,
      groundPivot: true,
      generatedOnly: true,
      sourcePack: 'hearthfold-furniture-interior',
      ...(id === HEARTHFOLD_INTERIOR_WINDOW
        ? {
            meshOffsetZ: 0.0725,
            meshRotationY: Math.PI,
            windowFrameBoundsFeet: windowFrameBoundsFeet(
              [-0.3149408102, 0, -0.1325000077],
              [0.3150455356, 0.7555985451, 0.0350000001]
            ),
          }
        : {}),
    });
    if (id !== HEARTHFOLD_INTERIOR_WINDOW) return [asset];
    return [
      asset,
      ...[
        ...new Map(
          HEARTHFOLD_VILLAGE_WINDOW_VARIANTS.map((part) => [part.interiorModelKey, part])
        ).values(),
      ].map((part) => {
        const glazing = HEARTHFOLD_WINDOW_GLAZING;
        const x = part.width / (glazing.maxX - glazing.minX);
        const y = part.height / (glazing.maxY - glazing.minY);
        const feet = (value) => (value * 10) / 3;
        return Object.freeze({
          ...asset,
          id: part.interiorModelKey,
          geometrySource: id,
          protectedAssetId: id,
          meshScaleX: x,
          meshScaleY: y,
          meshOffsetY: -glazing.minY / 2,
          meshOffsetZ: -glazing.z / 2,
          windowFrameBoundsFeet: {
            min: {
              x: feet(interiorWindowBounds.min.x * x),
              y: feet((interiorWindowBounds.min.y - glazing.minY) * y),
              z: feet(glazing.z - interiorWindowBounds.max.z),
            },
            max: {
              x: feet(interiorWindowBounds.max.x * x),
              y: feet((interiorWindowBounds.max.y - glazing.minY) * y),
              z: feet(glazing.z - interiorWindowBounds.min.z),
            },
          },
        });
      }),
    ];
  }),
  ...scenery('bush', 'bush', ['forestTemperate', 'forestConifer'], 2.4, [
    [
      'hearthfold-bush-round-01',
      'HF_Nat_Bush_Round_01',
      'assets/protected/hearthfold-bush-round-01.ttasset',
    ],
  ]),
  ...scenery('bush', 'bush', ['forestTemperate'], 2.4, [
    [
      'hearthfold-bush-flowering-01',
      'HF_Nat_Bush_Flowering_01',
      'assets/protected/hearthfold-bush-flowering-01.ttasset',
    ],
  ]),
  ...scenery('grass', 'grass', ['forestTemperate', 'forestConifer'], 0.9, [
    [
      'hearthfold-fern-arching-01',
      'HF_Nat_Fern_Arching_01',
      'assets/protected/hearthfold-fern-arching-01.ttasset',
    ],
    [
      'hearthfold-grass-tuft-01',
      'HF_Nat_Grass_Tuft_01',
      'assets/protected/hearthfold-grass-tuft-01.ttasset',
    ],
  ]),
  ...scenery('fungus', 'mushroom', ['forestTemperate', 'forestConifer', 'cavern'], 0.75, [
    [
      'hearthfold-mushroom-toadstool-01',
      'HF_Nat_Mushroom_Toadstool_01',
      'assets/protected/hearthfold-mushroom-toadstool-01.ttasset',
    ],
  ]),
  ...scenery('rock', 'rock', ['forestTemperate', 'forestConifer', 'cavern'], 2.8, [
    [
      'hearthfold-boulder-01',
      'HF_Nat_Rock_Boulder_01',
      'assets/protected/hearthfold-boulder-01.ttasset',
    ],
    [
      'hearthfold-boulder-02',
      'HF_Nat_Rock_Boulder_02',
      'assets/protected/hearthfold-boulder-02.ttasset',
    ],
  ]),
  ...[
    {
      id: 'hearthfold-cave-floor-a',
      source: 'HF_Min_Cave_Floor_A_01',
      path: 'assets/protected/hearthfold-cave-floor-a.ttasset',
    },
    {
      id: 'hearthfold-cave-floor-b',
      source: 'HF_Min_Cave_Floor_B_01',
      path: 'assets/protected/hearthfold-cave-floor-b.ttasset',
    },
  ].flatMap((asset) => {
    const tile = {
      ...asset,
      kind: 'surface',
      category: 'rock',
      biomes: HEARTHFOLD_CAVE_BIOMES,
      generatedBiomes: HEARTHFOLD_CAVE_BIOMES,
      unitScale: 0.5,
      generatedOnly: true,
      sourcePack: 'hearthfold-mines-caves-ruins',
    };
    const variants = [
      tile,
      ...(asset.id === 'hearthfold-cave-floor-a'
        ? [
            {
              ...tile,
              id: `${asset.id}-plain`,
              protectedAssetId: asset.id,
              geometrySource: asset.id,
              groundComponentOnly: true,
            },
          ]
        : []),
    ];
    return variants.flatMap((variant) => [
      Object.freeze(variant),
      ...[
        ['nw', -1, -1],
        ['ne', 1, -1],
        ['sw', -1, 1],
        ['se', 1, 1],
      ].map(([quadrant, x, z]) =>
        Object.freeze({
          ...variant,
          id: `${variant.id}-${quadrant}`,
          protectedAssetId: asset.id,
          geometrySource: asset.id,
          meshClip: Object.freeze({ x, z }),
        })
      ),
    ]);
  }),
  Object.freeze({
    id: 'hearthfold-cave-floor-ramp',
    source: 'HF_Min_Cave_Floor_Ramp_01',
    path: 'assets/protected/hearthfold-cave-floor-ramp.ttasset',
    kind: 'surface',
    category: 'rock',
    biomes: Object.freeze(['cavern']),
    generatedBiomes: Object.freeze(['cavern']),
    unitScale: 0.5,
    groundPivot: true,
    generatedOnly: true,
    sourcePack: 'hearthfold-mines-caves-ruins',
  }),
  Object.freeze({
    id: 'hearthfold-cave-column-01',
    source: 'HF_Min_Cave_Column_01',
    path: 'assets/protected/hearthfold-cave-column-01.ttasset',
    kind: 'formation',
    category: 'rock',
    biomes: Object.freeze(['cavern']),
    generatedBiomes: Object.freeze(['cavern']),
    targetHeight: 2.4,
    preserveProportions: true,
    sourcePack: 'hearthfold-mines-caves-ruins',
  }),
]);

const CAVE_WALL_TILES = Object.freeze(
  [
    {
      id: 'hearthfold-cave-wall-a',
      source: 'HF_Min_Cave_Wall_Straight_A_01',
      path: 'assets/protected/hearthfold-cave-wall-a.ttasset',
    },
    {
      id: 'hearthfold-cave-wall-b',
      source: 'HF_Min_Cave_Wall_Straight_B_01',
      path: 'assets/protected/hearthfold-cave-wall-b.ttasset',
    },
    {
      id: 'hearthfold-cave-wall-opening',
      source: 'HF_Min_Cave_Wall_Opening_01',
      path: 'assets/protected/hearthfold-cave-wall-opening.ttasset',
    },
    {
      id: 'hearthfold-cave-wall-corner-inner',
      source: 'HF_Min_Cave_Wall_CornerInner_01',
      path: 'assets/protected/hearthfold-cave-wall-corner-inner.ttasset',
    },
    {
      id: 'hearthfold-cave-wall-corner-outer',
      source: 'HF_Min_Cave_Wall_CornerOuter_01',
      path: 'assets/protected/hearthfold-cave-wall-corner-outer.ttasset',
    },
  ].flatMap((asset) => {
    const tile = {
      ...asset,
      kind: 'wall-surface',
      category: 'rock',
      biomes: HEARTHFOLD_CAVE_BIOMES,
      generatedBiomes: HEARTHFOLD_CAVE_BIOMES,
      unitScale: 0.5,
      generatedOnly: true,
      sourcePack: 'hearthfold-mines-caves-ruins',
    };
    if (/^hearthfold-cave-wall-[ab]$/.test(asset.id)) {
      const parts = [
        ['full', null],
        ['left', -1],
        ['right', 1],
      ];
      return [
        Object.freeze({ ...tile, pivotOffsetZ: -0.66 }),
        ...[false, true].flatMap((recessed) =>
          [0, 1, 2, 3].flatMap((profile) =>
            parts.map(([part, x]) => {
              const suffix = `${recessed ? '-recess' : ''}${profile ? `-relief-${profile}` : ''}-${part}`;
              return Object.freeze({
                ...tile,
                id: `${asset.id}${suffix}`,
                protectedAssetId: asset.id,
                ...(suffix === '-full' ? {} : { geometrySource: `${asset.id}-full` }),
                ...(profile ? { wallRelief: profile } : {}),
                ...(recessed ? { meshOffsetZ: -0.66 } : {}),
                ...(x === null ? {} : { meshClip: Object.freeze({ x }) }),
              });
            })
          )
        ),
      ];
    }
    if (asset.id === 'hearthfold-cave-wall-opening')
      return [
        Object.freeze({ ...tile, pivotOffsetZ: -0.66 }),
        Object.freeze({
          ...tile,
          id: `${asset.id}-aligned`,
          protectedAssetId: asset.id,
        }),
      ];
    const inner = asset.id.endsWith('-inner');
    return [
      Object.freeze(tile),
      ...['x', 'z'].map((axis) =>
        Object.freeze({
          ...tile,
          id: `${asset.id}-${axis}`,
          protectedAssetId: asset.id,
          geometrySource: asset.id,
          meshClip: Object.freeze({ diagonal: (axis === 'x') === inner ? -1 : 1 }),
        })
      ),
    ];
  })
);

export const HEARTHFOLD_CAVE_TILES = Object.freeze([
  ...CAVE_WALL_TILES,
  Object.freeze({
    id: 'hearthfold-cave-wall-opening-cap',
    source: 'HF_Min_Cave_Wall_Straight_A_01',
    path: 'assets/protected/hearthfold-cave-wall-a.ttasset',
    protectedAssetId: 'hearthfold-cave-wall-a',
    geometrySource: 'hearthfold-cave-wall-a',
    kind: 'wall-surface',
    category: 'rock',
    biomes: HEARTHFOLD_CAVE_BIOMES,
    generatedBiomes: HEARTHFOLD_CAVE_BIOMES,
    unitScale: 0.5,
    generatedOnly: true,
    sourcePack: 'hearthfold-mines-caves-ruins',
  }),
  Object.freeze({
    id: 'hearthfold-cave-wall-opening-aligned-cap',
    source: 'HF_Min_Cave_Wall_Straight_A_01',
    path: 'assets/protected/hearthfold-cave-wall-a.ttasset',
    protectedAssetId: 'hearthfold-cave-wall-a',
    geometrySource: 'hearthfold-cave-wall-a-full',
    kind: 'wall-surface',
    category: 'rock',
    biomes: HEARTHFOLD_CAVE_BIOMES,
    generatedBiomes: HEARTHFOLD_CAVE_BIOMES,
    unitScale: 0.5,
    generatedOnly: true,
    sourcePack: 'hearthfold-mines-caves-ruins',
  }),
  ...[
    {
      id: 'hearthfold-cave-ledge-straight',
      source: 'HF_Min_Cave_Ledge_Straight_01',
      path: 'assets/protected/hearthfold-cave-ledge-straight.ttasset',
      climbVisualStandOffTiles: 0.6,
    },
    {
      id: 'hearthfold-cave-ledge-corner',
      source: 'HF_Min_Cave_Ledge_Corner_01',
      path: 'assets/protected/hearthfold-cave-ledge-corner.ttasset',
    },
  ].flatMap((asset) => {
    const tile = {
      ...asset,
      kind: 'wall-surface',
      category: 'rock',
      biomes: HEARTHFOLD_CAVE_BIOMES,
      generatedBiomes: HEARTHFOLD_CAVE_BIOMES,
      unitScale: 0.5,
      generatedOnly: true,
      sourcePack: 'hearthfold-mines-caves-ruins',
    };
    const parts = asset.id.endsWith('-straight')
      ? [
          ['full', null],
          ['left', Object.freeze({ x: -1 })],
          ['right', Object.freeze({ x: 1 })],
        ]
      : [
          ['x', Object.freeze({ diagonal: 1 })],
          ['z', Object.freeze({ diagonal: -1 })],
        ];
    return [
      Object.freeze(tile),
      ...parts.map(([part, meshClip]) =>
        Object.freeze({
          ...tile,
          id: `${asset.id}-${part}`,
          protectedAssetId: asset.id,
          geometrySource: asset.id,
          ...(meshClip ? { meshClip } : {}),
        })
      ),
    ];
  }),
]);

export const HEARTHFOLD_GENERATION_BIOMES = Object.freeze(Object.keys(HEARTHFOLD_BIOME_WEIGHTS));

export const HEARTHFOLD_SPIRE = spireKit(sceneryAssets);
export const HEARTHFOLD_MINSTER = minsterKit(sceneryAssets);
export const HEARTHFOLD_MINSTER_DEFENCES = minsterDefenceKit(sceneryAssets);
export const HEARTHFOLD_MINSTER_WATCH = minsterWatchKit(sceneryAssets);

export const HEARTHFOLD_SCENERY_ASSETS = Object.freeze([
  ...sceneryAssets,
  ...HEARTHFOLD_SPIRE.models,
  ...HEARTHFOLD_MINSTER.models,
  ...HEARTHFOLD_MINSTER_DEFENCES.models,
  ...HEARTHFOLD_MINSTER_WATCH.models,
  ...HEARTHFOLD_BAILEY_ASSETS,
  ...baileySlateAssets(sceneryAssets),
  ...baileyRangeAssets(sceneryAssets.find(({ id }) => id === HEARTHFOLD_HERBALIST_KIT.wall)),
]);

const byId = new Map(
  [...HEARTHFOLD_SCENERY_ASSETS, ...HEARTHFOLD_CAVE_TILES].map((asset) => [asset.id, asset])
);

export function getHearthfoldAsset(id) {
  return byId.get(id) || null;
}
import {
  HEARTHFOLD_VILLAGE_ASSETS,
  HEARTHFOLD_VILLAGE_SUPPORT_VERSIONS,
  HEARTHFOLD_VILLAGE_WINDOW_VARIANTS,
} from './HearthfoldVillageAssets.js';
