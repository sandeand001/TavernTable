import { HEARTHFOLD_CITY_RESIDENCES } from './HearthfoldCityAssets.js';
import { HEARTHFOLD_CITY_COMMERCE } from './HearthfoldCityCommerceAssets.js';
import { HEARTHFOLD_CITY_CRAFTS } from './HearthfoldCityCraftAssets.js';
import { HEARTHFOLD_CITY_HOSPITALITY } from './HearthfoldCityHospitalityAssets.js';
import { HEARTHFOLD_CITY_CIVIC } from './HearthfoldCityCivicAssets.js';
import { HEARTHFOLD_CITY_SERVICES } from './HearthfoldCityServicesAssets.js';
import { HEARTHFOLD_CITY_DEFENCES } from './HearthfoldCityDefenceAssets.js';
import { COMPACT_SPIRAL_STAIR } from '../terrain/TerrainConstants.js';

export const HEARTHFOLD_VILLAGE_SUPPORT = Object.freeze({
  storehouse: Object.freeze({
    version: 'hearthfold-receiving-storehouse-v1',
    name: 'Storehouse',
    length: 12,
    width: 10,
    heightFeet: 10,
    origin: Object.freeze({ x: 0, z: 3 }),
    mode: 'separate',
    doorU: 6.1 / 12,
    doorWidth: 2.34,
    doorHeight: 8,
  }),
  covered: Object.freeze({
    version: 'hearthfold-rotunda-shrine-v1',
    name: 'Columned Rotunda Shrine',
    length: 7.3,
    width: 7.3,
    heightFeet: 15,
    origin: Object.freeze({ x: 0, z: 0 }),
    mode: 'open',
  }),
  shrine: Object.freeze({
    version: 'hearthfold-apsidal-shrine-v1',
    name: 'Apsidal Neighborhood Shrine',
    length: 7.72,
    width: 8,
    heightFeet: 30,
    floorMetres: 0.21,
    origin: Object.freeze({ x: 1.86, z: 0 }),
    mode: 'separate',
    doorU: 2 / 7.72,
    doorWidth: 2.08,
    doorHeight: (2.26 * 10) / 3,
  }),
  wayside: Object.freeze({
    version: 'hearthfold-cairn-altar-v1',
    name: 'Ribboned Cairn Wayside Altar',
    length: 3,
    width: 3,
    heightFeet: 10,
    origin: Object.freeze({ x: 0, z: 0 }),
    mode: 'open',
  }),
  watch: Object.freeze({
    version: 'hearthfold-native-watch-post-v1',
    name: 'Stone and Timber Watch Post',
    length: 3.2,
    width: 3.2,
    heightFeet: 30,
    floorMetres: 0.1749,
    origin: Object.freeze({ x: 0.6718028, z: -0.292044 }),
    mode: 'separate',
    doorU: 0.53125,
    doorWidth: 1,
    doorHeight: ((1.953 - 0.1749) * 10) / 3,
    deckMetres: 5.810849666595459,
  }),
  lookout: Object.freeze({
    version: 'hearthfold-palisade-lookout-v1',
    name: 'Palisade Lookout',
    length: 4,
    width: 3,
    heightFeet: 25,
    origin: Object.freeze({ x: 0, z: -0.8 }),
    mode: 'open',
    deckMetres: 4.2,
  }),
  checkpoint: Object.freeze({
    version: 'hearthfold-gate-checkpoint-v1',
    name: 'Gate and Shelter Checkpoint',
    length: 12,
    width: 8,
    heightFeet: 10,
    origin: Object.freeze({ x: 0, z: 0 }),
    mode: 'open',
  }),
  familyCottage: Object.freeze({
    version: 'hearthfold-family-cottage-v1',
    name: 'Family Cottage',
    length: 8.34,
    width: 5.74,
    heightFeet: 30,
    floorMetres: 0.417067289352417,
    origin: Object.freeze({ x: -0.34034836292266846, z: -0.34026074409484863 }),
    mode: 'separate',
    storeys: 2,
    doorU: 0.5 - 0.9 / 8.34,
    doorWidth: 1.18,
    doorHeight: 6.8,
    sourceShell: 'hearthfold-family-cottage-walls',
    sourceRoof: 'hearthfold-family-cottage-roof',
    sourceWalls: Object.freeze({ bottom: 0.3170673, top: 3.3670673, thickness: 0.2 }),
    sourcePeak: 7.05,
    sourceWindows: Object.freeze(
      [
        {
          floor: 0,
          side: 'south',
          x: -3.34035,
          z: 2.52974,
          width: 0.93,
          sill: 1.63707,
          height: 1,
          insideAlong: 12.5,
        },
        {
          floor: 0,
          side: 'south',
          x: 1.70965,
          z: 2.52974,
          width: 1.28,
          sill: 1.63707,
          height: 1,
          insideAlong: 32.5,
        },
        {
          floor: 0,
          side: 'north',
          x: -1.54035,
          z: -3.21026,
          width: 0.98,
          sill: 1.63707,
          height: 1,
          insideAlong: 17.5,
        },
        {
          floor: 0,
          side: 'north',
          x: 2.05965,
          z: -3.21026,
          width: 0.98,
          sill: 1.63707,
          height: 1,
          insideAlong: 32.5,
        },
        {
          floor: 0,
          side: 'west',
          x: -4.51035,
          z: -0.64026,
          width: 0.98,
          sill: 1.63707,
          height: 1,
          insideAlong: 17.5,
        },
        {
          floor: 1,
          side: 'south',
          x: 1.50965,
          z: 1.93974,
          width: 0.83,
          sill: 4.56479,
          height: 0.85,
          insideAlong: 32.5,
        },
        {
          floor: 1,
          side: 'west',
          x: -4.51035,
          z: -0.34026,
          width: 0.7,
          sill: 4.06707,
          height: 0.8,
          insideAlong: 12.5,
        },
      ].map(Object.freeze)
    ),
    extraDoors: Object.freeze([
      Object.freeze({
        id: 'side',
        side: 'east',
        u: 0.5 - 1.2 / 5.74,
        widthFeet: (0.98 * 10) / 3,
        heightFeet: (1.98 * 10) / 3,
      }),
    ]),
  }),
  longhouse: Object.freeze({
    version: 'hearthfold-longhouse-v1',
    name: 'Longhouse',
    length: 10.2648964,
    width: 5.2865062,
    heightFeet: 30,
    floorMetres: 0.4157146215438843,
    origin: Object.freeze({ x: -0.007002830505371094, z: -0.19967031478881836 }),
    mode: 'separate',
    storeys: 1,
    doorU: 0.5 - 2.4 / 10.2648964,
    doorWidth: 1.13,
    doorHeight: 6.7,
    sourceShell: 'hearthfold-longhouse-walls',
    sourceRoof: 'hearthfold-longhouse-roof',
    sourceWalls: Object.freeze({ bottom: 0.3157146, top: 3.2131228, thickness: 0.2 }),
    sourcePeak: 7.5,
    sourceWindows: Object.freeze(
      [
        {
          floor: 0,
          side: 'south',
          x: -4.007,
          z: 2.44358,
          width: 0.78,
          sill: 1.36571,
          height: 0.8,
          insideAlong: 7.5,
        },
        {
          floor: 0,
          side: 'south',
          x: -0.607,
          z: 2.44358,
          width: 0.78,
          sill: 1.36571,
          height: 0.8,
          insideAlong: 27.5,
        },
        {
          floor: 0,
          side: 'north',
          x: -3.007,
          z: -2.84292,
          width: 0.78,
          sill: 1.36571,
          height: 0.8,
          insideAlong: 22.5,
        },
        {
          floor: 0,
          side: 'north',
          x: 0.993,
          z: -2.84292,
          width: 0.78,
          sill: 1.36571,
          height: 0.8,
          insideAlong: 37.5,
        },
        {
          floor: 0,
          side: 'west',
          x: -5.13945,
          z: -0.19967,
          width: 0.78,
          sill: 1.36571,
          height: 0.8,
          insideAlong: 17.5,
        },
      ].map(Object.freeze)
    ),
    extraDoors: Object.freeze([
      Object.freeze({
        id: 'loading',
        side: 'south',
        u: 0.5 + 2.9 / 10.2648964,
        widthFeet: (2.06 * 10) / 3,
        heightFeet: 7,
      }),
    ]),
  }),
  windmill: Object.freeze({
    version: 'hearthfold-windmill-v1',
    name: 'Windmill',
    length: 5.479104,
    width: 5.4588654,
    heightFeet: 30,
    floorMetres: 0.55,
    origin: Object.freeze({ x: -0.0024640560150146484, z: -0.3045867681503296 }),
    mode: 'separate',
    storeys: 3,
    doorU: 0.5,
    doorWidth: 1,
    doorHeight: 7.1,
    sourceShell: 'hearthfold-windmill-walls',
    sourceRoof: 'hearthfold-windmill-roof',
    sourceMotion: 'hearthfold-windmill-sails',
    sourceDoorPosition: Object.freeze({ x: -0.001575, z: 2.0124720931 }),
    sourceDoorOutline: Object.freeze(
      [
        [-0.50154, 0.55],
        [0.49839, 0.55],
        [0.49638, 2.14973],
        [0.31163, 2.56564],
        [0.11304, 2.6843],
        [0.08675, 2.69072],
        [-0.08675, 2.69072],
        [-0.1135, 2.68431],
        [-0.3138, 2.56564],
        [-0.49961, 2.14973],
      ].map(Object.freeze)
    ),
    sourceWalls: Object.freeze({ bottom: 0.55, top: 6.95, thickness: 0.28 }),
    sourcePeak: 9.5,
    round: true,
    sourceWindows: Object.freeze(
      [
        {
          floor: 0,
          side: 'west',
          x: -1.9843,
          z: 1.25039,
          width: 0.44,
          sill: 1.53,
          height: 0.84,
          insideAlong: 17.5,
        },
        {
          floor: 0,
          side: 'north',
          x: 1.6834,
          z: -2.17015,
          width: 0.41,
          sill: 1.58,
          height: 0.84,
          insideAlong: 17.5,
        },
        {
          floor: 0,
          side: 'east',
          x: 2.48096,
          z: -0.39459,
          width: 0.48,
          sill: 2.18,
          height: 0.84,
          insideAlong: 17.5,
        },
        {
          floor: 1,
          side: 'east',
          x: 1.85922,
          z: 1.01671,
          width: 0.44,
          sill: 4.38,
          height: 0.84,
          insideAlong: 17.5,
        },
        {
          floor: 1,
          side: 'north',
          x: -0.23777,
          z: -2.59724,
          width: 0.48,
          sill: 4.63,
          height: 0.84,
          insideAlong: 17.5,
        },
      ].map(Object.freeze)
    ),
  }),
  watermill: Object.freeze({
    version: 'hearthfold-watermill-v1',
    name: 'Watermill',
    length: 6,
    width: 7.2,
    heightFeet: 30,
    floorMetres: 0.0039066,
    origin: Object.freeze({ x: 1.0430202, z: 0.6320968 }),
    mode: 'separate',
    storeys: 2,
    doorU: 0.5 + 0.95 / 6,
    doorWidth: 1.2,
    doorHeight: 7.2,
    sourceShell: 'hearthfold-watermill-walls',
    sourceRoof: 'hearthfold-watermill-roof',
    sourceMotion: 'hearthfold-watermill-wheel',
    interiorWallHeightFeet: Object.freeze({ 1: 12 }),
    sourceWalls: Object.freeze({ bottom: 0.0039066, top: 5.25, thickness: 0.2 }),
    sourcePeak: 8.25,
    roofAlongX: false,
    sourceWindows: Object.freeze(
      [
        {
          floor: 0,
          side: 'south',
          x: -0.50698,
          z: 4.2321,
          width: 0.71,
          sill: 1.03891,
          height: 0.73,
          insideAlong: 2.5,
          maxCreatureSize: 'tiny',
        },
        {
          floor: 0,
          side: 'east',
          x: 4.04302,
          z: 0.6321,
          width: 0.71,
          sill: 1.03891,
          height: 0.73,
          insideAlong: 17.5,
          maxCreatureSize: 'tiny',
        },
        {
          floor: 0,
          side: 'west',
          x: -1.95698,
          z: 3.3821,
          width: 0.61,
          sill: 1.03891,
          height: 0.68,
          insideAlong: 27.5,
          maxCreatureSize: 'tiny',
        },
        {
          floor: 1,
          side: 'south',
          x: 1.04302,
          z: 4.3571,
          width: 0.91,
          sill: 3.33891,
          height: 0.88,
          insideAlong: 17.5,
        },
        {
          floor: 1,
          side: 'north',
          x: 1.04302,
          z: -2.9679,
          width: 0.76,
          sill: 3.38891,
          height: 0.78,
          insideAlong: 17.5,
        },
        {
          floor: 1,
          side: 'east',
          x: 4.04302,
          z: 1.0071,
          width: 0.76,
          sill: 3.38891,
          height: 0.78,
          insideAlong: 17.5,
        },
        {
          floor: 1,
          side: 'west',
          x: -1.95698,
          z: 2.6571,
          width: 0.76,
          sill: 3.38891,
          height: 0.78,
          insideAlong: 27.5,
        },
        {
          floor: 1,
          side: 'south',
          x: 1.04302,
          z: 4.3571,
          width: 0.46,
          sill: 5.48891,
          height: 0.53,
          insideAlong: 17.5,
          maxCreatureSize: 'tiny',
        },
      ].map(Object.freeze)
    ),
    extraDoors: Object.freeze([
      Object.freeze({
        id: 'rear',
        side: 'north',
        u: 0.5 - 1.4 / 6,
        widthFeet: 3.5,
        heightFeet: (2.05 * 10) / 3,
      }),
    ]),
  }),
  ...HEARTHFOLD_CITY_RESIDENCES,
  ...HEARTHFOLD_CITY_COMMERCE,
  ...HEARTHFOLD_CITY_CRAFTS,
  ...HEARTHFOLD_CITY_HOSPITALITY,
  ...HEARTHFOLD_CITY_CIVIC,
  ...HEARTHFOLD_CITY_SERVICES,
  ...HEARTHFOLD_CITY_DEFENCES,
});

export const HEARTHFOLD_VILLAGE_SUPPORT_VERSIONS = Object.freeze(
  Object.values(HEARTHFOLD_VILLAGE_SUPPORT).map(({ version }) => version)
);

export const HEARTHFOLD_VILLAGE_WINDOW_VARIANTS = Object.freeze(
  Object.entries(HEARTHFOLD_VILLAGE_SUPPORT).flatMap(([kind, profile]) =>
    (profile.sourceWindows ?? []).map((part, index) =>
      Object.freeze({
        ...part,
        profileVersion: profile.version,
        interiorModelKey:
          part.interiorModelKey ??
          `hearthfold-village-window-${kind.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}-${index}`,
      })
    )
  )
);

export function getHearthfoldVillageSupport(spec) {
  return Object.values(HEARTHFOLD_VILLAGE_SUPPORT).find(
    ({ version }) => version === spec?.appearance?.kit
  );
}

export function hearthfoldVillageNativeLevels(spec) {
  const profile = getHearthfoldVillageSupport(spec);
  return profile?.deckMetres
    ? [
        {
          id: 1,
          elevationFeet: ((profile.deckMetres - (profile.floorMetres ?? 0)) * 10) / 3,
          openings: [],
        },
      ]
    : [];
}

export const HEARTHFOLD_CARGO_PLANKS = Object.freeze(
  Array.from({ length: 8 }, (_, row) =>
    Object.freeze([1, 2, 3, 4].map((quarters) => `hearthfold-cargo-plank-${row}-${quarters}`))
  )
);

export const HEARTHFOLD_COMPACT_STAIR_FLOOR_CUTS = Object.freeze(
  [-0.5, 0, 0.5, 1, 1.5]
    .flatMap((x, ix) =>
      [-1.5, -1, -0.5, 0, 0.5].map((z, iz) => ({
        id: `hearthfold-compact-stair-floor-${ix}-${iz}`,
        x,
        z,
      }))
    )
    .filter(
      ({ x, z }) =>
        Math.hypot(x - Math.max(0, Math.min(1, x)), z - Math.max(-1, Math.min(0, z))) <
        COMPACT_SPIRAL_STAIR.radiusFeet / 5
    )
    .map(Object.freeze)
);

export const HEARTHFOLD_VILLAGE_KIT = Object.freeze({
  cargoDoor: 'hearthfold-cargo-loading-door-wall',
  cargoFloor: 'hearthfold-cargo-interior-floor',
  hoist: 'hearthfold-cargo-gable-hoist',
  rotunda: 'hearthfold-rotunda-source',
  rotundaBase: 'hearthfold-rotunda-colonnade',
  rotundaRoof: 'hearthfold-rotunda-dome',
  cairn: 'hearthfold-ribboned-cairn',
  apse: 'hearthfold-apse-source',
  apseWall: 'hearthfold-apse-sanctuary',
  apseRoof: 'hearthfold-apse-roof',
  watch: 'hearthfold-watchtower-source',
  watchRoofless: 'hearthfold-watchtower-roofless',
  watchRoof: 'hearthfold-watchtower-roof',
  lookout: 'hearthfold-palisade-lookout-source',
  lookoutRoofless: 'hearthfold-palisade-lookout-roofless',
  lookoutRoof: 'hearthfold-palisade-lookout-roof',
  gate: 'hearthfold-palisade-gate-source',
  gateFrame: 'hearthfold-palisade-gate-frame',
  palisade: 'hearthfold-palisade-wall',
  canopy: 'hearthfold-checkpoint-canopy',
  campTable: 'hearthfold-camp-folding-table',
  campChair: 'hearthfold-camp-officer-chair',
  campaignChest: 'hearthfold-camp-campaign-chest',
  roadSign: 'hearthfold-camp-road-sign',
  hitchingPost: 'hearthfold-camp-hitching-post',
  tarp: 'hearthfold-camp-covered-supplies',
  bench: 'hearthfold-outdoor-plank-bench',
  offering: 'hearthfold-tripod-offering-bowl',
  cargoMainWest: 'hearthfold-cargo-valley-main-west',
  cargoMainEast: 'hearthfold-cargo-valley-main-east',
  cargoHeadEast: 'hearthfold-cargo-valley-head-east',
  cargoHeadWest: 'hearthfold-cargo-valley-head-west',
  cargoRidge: 'hearthfold-cargo-joining-ridge',
  apseShoulderNorth: 'hearthfold-apse-shoulder-north',
  apseShoulderSouth: 'hearthfold-apse-shoulder-south',
  apseJoiningGable: 'hearthfold-apse-joining-gable',
  familyCottage: 'hearthfold-family-cottage-source',
  longhouse: 'hearthfold-longhouse-source',
  windmill: 'hearthfold-windmill-source',
  watermill: 'hearthfold-watermill-source',
  grainPile: 'hearthfold-mill-grain-pile',
  grainSack: 'hearthfold-mill-grain-sack',
  openGrain: 'hearthfold-mill-open-grain',
});

const source = (id, model, sourcePack, kind = 'construction-piece') => ({
  id,
  source: model,
  path: `assets/protected/${id}.ttasset`,
  sourcePack,
  kind,
});
const derivative = (id, original, options) => ({
  ...original,
  id,
  protectedAssetId: original.id,
  geometrySource: original.id,
  ...options,
});
const K = HEARTHFOLD_VILLAGE_KIT;
const rotunda = source(K.rotunda, 'HF_Tmp_Temple_Rotunda_Open_01', 'hearthfold-temple-graveyard');
const apse = source(K.apse, 'HF_Tmp_Chapel_Apse_Round_01', 'hearthfold-temple-graveyard');
const watch = source(K.watch, 'HF_Vil_Building_Watchtower_01', 'hearthfold-village');
const lookout = source(
  K.lookout,
  'HF_Cmp_Palisade_Lookout_Tower_01',
  'hearthfold-camps-siege-travel'
);
const gate = source(K.gate, 'HF_Cmp_Palisade_Gate_01', 'hearthfold-camps-siege-travel');
const familyCottage = source(
  K.familyCottage,
  'HF_Vil_House_Cottage_Medium_01',
  'hearthfold-village'
);
const longhouse = source(K.longhouse, 'HF_Vil_House_Longhouse_01', 'hearthfold-village');
const windmill = source(K.windmill, 'HF_Vil_Building_Windmill_01', 'hearthfold-village');
const watermill = source(K.watermill, 'HF_Vil_Building_Watermill_01', 'hearthfold-village');
const eave = source(
  'hearthfold-log-home-slate-eave',
  'HF_Mod_Roof_Slate_Slope_Eave_2m_01',
  'hearthfold-modular-building'
);
const ridge = source(
  'hearthfold-log-home-slate-ridge',
  'HF_Mod_Roof_Slate_Ridge_2m_01',
  'hearthfold-modular-building'
);
const chapelWall = source(
  'hearthfold-chapel-wall',
  'HF_Tmp_Chapel_Wall_Plain_01',
  'hearthfold-temple-graveyard'
);
const chapelGable = source(
  'hearthfold-chapel-rose-gable',
  'HF_Tmp_Chapel_Gable_Rose_01',
  'hearthfold-temple-graveyard'
);
const timberFloor = source(
  'hearthfold-cottage-floor',
  'HF_Mod_Floor_Storey_Timber_2x2_01',
  'hearthfold-modular-building'
);
const plane = (x, z, distance) => ({ normal: { x, y: 0, z }, distance });
const watchDoor = Object.freeze({
  minX: 0.13,
  maxX: 0.642,
  minY: 0,
  maxY: 0.987,
  minZ: 0.51,
  maxZ: 0.65,
});
const cargoPlankSurface = {
  meshClipY: { side: 'above', height: 0 },
  // Raised nail heads must not be collapsed onto the plank faces.
  meshComponentExclusions: [{ minX: 0, maxX: 1, minY: 0, maxY: 0.01, minZ: -1, maxZ: 0 }],
  flattenGround: true,
  flattenTopFacesOnly: true,
};

export const HEARTHFOLD_VILLAGE_ASSETS = Object.freeze(
  [
    familyCottage,
    longhouse,
    windmill,
    watermill,
    source(K.grainPile, 'HF_Vil_Sack_Pile_02', 'hearthfold-village', 'furniture'),
    source(K.grainSack, 'HF_Vil_Sack_Single_01', 'hearthfold-village', 'furniture'),
    source(K.openGrain, 'HF_Vil_Sack_Open_03', 'hearthfold-village', 'furniture'),
    ...[
      [
        familyCottage,
        'hearthfold-family-cottage',
        3.3670673,
        null,
        [
          { minX: -0.92, maxX: -0.32, minY: 0.2, maxY: 1.26, minZ: 1.1, maxZ: 1.38 },
          { minX: 1.75, maxX: 1.81, minY: 0.2, maxY: 1.21, minZ: -1.02, maxZ: -0.52 },
        ],
      ],
      [
        longhouse,
        'hearthfold-longhouse',
        3.2131228,
        null,
        [
          { minX: -1.49, maxX: -0.915, minY: 0.2, maxY: 1.235, minZ: 1.07, maxZ: 1.37 },
          { minX: 0.93, maxX: 1.965, minY: 0.2, maxY: 1.27, minZ: 1.07, maxZ: 1.37 },
        ],
      ],
      [
        windmill,
        'hearthfold-windmill',
        6.95,
        'HF_Vil_Building_Windmill_01',
        [{ minX: -0.26, maxX: 0.26, minY: 0.27, maxY: 1.36, minZ: 0.94, maxZ: 1.07 }],
      ],
      [
        watermill,
        'hearthfold-watermill',
        5.25,
        'HF_Vil_Building_Watermill_01',
        [
          { minX: 0.69, maxX: 1.3, minY: -0.001, maxY: 1.1, minZ: 1.95, maxZ: 2.4 },
          { minX: -0.46, maxX: 0.1, minY: -0.001, maxY: 1.05, minZ: -1.5, maxZ: -1.32 },
        ],
      ],
    ].flatMap(([original, prefix, eave, meshNode, meshComponentExclusions]) => [
      derivative(`${prefix}-walls`, original, {
        meshClipY: { side: 'below', height: eave / 2 },
        ...(meshNode ? { meshNode } : {}),
        meshComponentExclusions,
      }),
      derivative(`${prefix}-roof`, original, {
        meshClipY: { side: 'above', height: eave / 2 },
        ...(meshNode ? { meshNode } : {}),
      }),
    ]),
    derivative('hearthfold-windmill-sails', windmill, {
      meshNode: 'HF_Vil_Building_Windmill_01_Sails',
      animationClip: 'Loop',
    }),
    derivative('hearthfold-watermill-wheel', watermill, {
      meshNode: 'HF_Vil_Building_Watermill_01_Wheel',
      animationClip: 'Loop',
    }),
    source(K.cargoDoor, 'HF_Mod_Wall_Timber_DoorBarn_4m_01', 'hearthfold-modular-building'),
    source(K.hoist, 'HF_Mod_Gable_HoistBeam_01', 'hearthfold-modular-building'),
    derivative(K.cargoFloor, timberFloor, cargoPlankSurface),
    ...HEARTHFOLD_COMPACT_STAIR_FLOOR_CUTS.map(({ id, x, z }) => {
      const radius = COMPACT_SPIRAL_STAIR.radiusFeet / 5;
      const segments = COMPACT_SPIRAL_STAIR.openingSegments;
      return derivative(id, timberFloor, {
        groundOverlay: true,
        meshCutouts: [
          {
            min: { x: x - radius, y: -100, z: z - radius },
            max: { x: x + radius, y: 100, z: z + radius },
            planes: Array.from({ length: segments }, (_, index) => {
              const angle = ((index + 0.5) * Math.PI * 2) / segments;
              const nx = Math.cos(angle),
                nz = Math.sin(angle);
              return {
                normal: { x: nx, y: 0, z: nz },
                distance: nx * x + nz * z + radius * Math.cos(Math.PI / segments),
              };
            }),
          },
        ],
      });
    }),
    ...HEARTHFOLD_CARGO_PLANKS.flatMap((keys, row) =>
      keys.map((id, width) =>
        derivative(id, timberFloor, {
          ...cargoPlankSurface,
          meshClipPlanes: [
            plane(1, 0, (width + 1) / 4),
            plane(0, 1, -row / 8),
            plane(0, -1, (row + 1) / 8),
          ],
          meshOffsetZ: row / 8,
        })
      )
    ),
    rotunda,
    derivative(K.rotundaBase, rotunda, { meshClipY: { side: 'below', height: 1.96 } }),
    derivative(K.rotundaRoof, rotunda, { meshClipY: { side: 'above', height: 1.96 } }),
    source(K.cairn, 'HF_Tmp_Shrine_Cairn_Ribbons_01', 'hearthfold-temple-graveyard'),
    apse,
    derivative(K.apseWall, apse, { meshClipY: { side: 'below', height: 2.39 } }),
    derivative(K.apseRoof, apse, { meshClipY: { side: 'above', height: 2.39 } }),
    watch,
    derivative(K.watchRoofless, watch, {
      meshComponentExclusions: [watchDoor],
      meshClipY: { side: 'below', height: 3.8765 },
    }),
    derivative(K.watchRoof, watch, { meshClipY: { side: 'above', height: 3.8765 } }),
    lookout,
    derivative(K.lookoutRoofless, lookout, { meshClipY: { side: 'below', height: 3.1 } }),
    derivative(K.lookoutRoof, lookout, { meshClipY: { side: 'above', height: 3.1 } }),
    gate,
    derivative(K.gateFrame, gate, {
      meshComponentExclusions: [
        { minX: -0.76, maxX: 0.76, minY: 0, maxY: 1.51, minZ: -0.35, maxZ: 0.3 },
      ],
    }),
    source(K.palisade, 'HF_Cmp_Palisade_Wall_01', 'hearthfold-camps-siege-travel'),
    source(K.canopy, 'HF_Mkt_Awning_Frame_Green_01', 'hearthfold-market'),
    ...[
      [K.campTable, 'HF_Cmp_Table_Folding_Camp_01'],
      [K.campChair, 'HF_Cmp_Chair_Folding_Officer_01'],
      [K.campaignChest, 'HF_Cmp_Chest_Campaign_01'],
      [K.roadSign, 'HF_Cmp_Sign_Board_Stake_01'],
      [K.hitchingPost, 'HF_Cmp_Hitching_Post_01'],
      [K.tarp, 'HF_Cmp_Supply_Pile_Tarp_01'],
    ].map(([id, model]) => source(id, model, 'hearthfold-camps-siege-travel', 'furniture')),
    source(K.bench, 'HF_Fur_Bench_Plank_01', 'hearthfold-furniture-interior', 'furniture'),
    source(
      K.offering,
      'HF_Tmp_Offering_Bowl_Tripod_01',
      'hearthfold-temple-graveyard',
      'furniture'
    ),
    derivative(K.cargoMainWest, eave, { meshClipPlanes: [plane(1, 1, 0)] }),
    derivative(K.cargoMainEast, eave, { meshClipPlanes: [plane(-1, 1, -1)] }),
    derivative(K.cargoHeadEast, eave, {
      meshClipPlanes: [plane(1, 1, 0), plane(1, -1, 2)],
    }),
    derivative(K.cargoHeadWest, eave, {
      meshClipPlanes: [plane(-1, -1, 1), plane(-1, 1, -1)],
    }),
    derivative(K.cargoRidge, ridge, {
      meshClipPlanes: [plane(1, 1, 1), plane(1, -1, 1), plane(1, 0, 0.875)],
    }),
    derivative(K.apseShoulderNorth, chapelWall, { meshClipPlanes: [plane(-1, 0, -0.45)] }),
    derivative(K.apseShoulderSouth, chapelWall, { meshClipPlanes: [plane(1, 0, -0.45)] }),
    derivative(K.apseJoiningGable, chapelGable, {
      meshClipY: { side: 'above', height: 2.5 },
      meshClipPlanes: [{ normal: { x: 0, y: 1, z: 0 }, distance: 5.331 }],
    }),
  ].map((asset) =>
    Object.freeze({
      ...asset,
      category: 'prop',
      biomes: Object.freeze(['town']),
      generatedBiomes: Object.freeze(['town']),
      generatedOnly: true,
      groundPivot: true,
      unitScale: 0.5,
    })
  )
);
