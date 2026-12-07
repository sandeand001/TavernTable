import { composeHearthfoldCityBuilding } from './HearthfoldCityAssets.js';
import { HEARTHFOLD_CITY_APERTURES } from './HearthfoldCityCommerceAssets.js';
import {
  HEARTHFOLD_HOSPITALITY_SOURCE_MODELS,
  HEARTHFOLD_HOSPITALITY_WINDOW_LAYOUTS,
} from './HearthfoldHospitalityAssets.js';

const wall = (family, type, x, z, angle, side, normal, doorId) => ({
  family,
  type,
  position: [x, 0, z],
  angle,
  side,
  normal,
  ...(doorId ? { doorId } : {}),
});
const chimney = (x, z, bottom, top) => [
  ...Array.from({ length: top - bottom }, (_, index) => ({
    source: 'HF_Mod_Chimney_Brick_Stack_1m_01',
    position: [x, bottom + index, z],
  })),
  { source: 'HF_Mod_Chimney_Brick_Cap_01', position: [x, top, z] },
];
const common = {
  floorMetres: 0,
  floorOffset: 0.017,
  foundationMetres: -0.5,
  chimneys: false,
  apertures: {
    ...HEARTHFOLD_CITY_APERTURES,
    DoorBarn: { center: 2.1, width: 2.34, sill: 0, height: 2.4 },
  },
  axis: 'depth',
};
const definitions = {
  cityWarehouse: {
    ...common,
    version: 'hearthfold-city-warehouse-v1',
    name: 'City Warehouse',
    length: 8,
    width: 12,
    storeys: 2,
    heightFeet: 30,
    ground: 'Stone',
    upper: 'Stone',
    covering: 'Slate',
    interiors: [
      { cols: 9, rows: 14 },
      { cols: 9, rows: 14 },
    ],
    assemblies: [
      {
        width: 4,
        depth: 12,
        storeys: 2,
        east: false,
        frontTypes: [
          ['Door', 'Window'],
          ['Window', 'Window'],
        ],
        rearTypes: [
          ['Door', '2m'],
          ['Window', '2m'],
        ],
        frontDoorIds: { 0: 'main' },
        rearDoorIds: { 0: 'office-rear' },
      },
      {
        x: 4,
        width: 4,
        depth: 12,
        storeys: 2,
        west: false,
        ground: 'Brick',
        upper: 'Brick',
        frontTypes: [
          ['DoorBarn', 'none'],
          ['DoorBarn', 'none'],
        ],
        frontDoorIds: [['loading'], ['upper-loading']],
        rearTypes: [
          ['2m', 'Door'],
          ['Window', '2m'],
        ],
        rearDoorIds: { 1: 'receiving' },
      },
    ],
    additionalModules: [
      ...[6, 8].map((x) => ({
        modelKey: 'hearthfold-hospitality-open-loading-platform',
        position: [x, 3, 0],
        angle: Math.PI,
        layer: 'ground',
        bounds: { min: [0, -0.08, 0], max: [2, 0, 1.25] },
      })),
      { source: 'HF_Mod_Gable_HoistBeam_01', position: [6, 6, -0.1], angle: Math.PI },
    ],
  },
  countingHouse: {
    ...common,
    version: 'hearthfold-counting-house-v1',
    name: 'Counting House',
    length: 6,
    width: 10,
    storeys: 2,
    heightFeet: 35,
    ground: 'Stone',
    upper: 'Stone',
    covering: 'Slate',
    interiors: [
      { cols: 7, rows: 11 },
      { cols: 7, rows: 9 },
    ],
    assemblies: [
      {
        z: 2,
        width: 6,
        depth: 8,
        storeys: 2,
        frontTypes: [
          ['2m', 'Door', '2m'],
          ['Window', '2m', 'Window'],
        ],
        frontExternal: false,
        rearTypes: [
          ['2m', 'Door', '2m'],
          ['Window', '2m', 'Window'],
        ],
        eastTypes: [
          ['2m', 'Window', '2m', '2m'],
          ['2m', 'Window', '2m', 'Window'],
        ],
        rearDoorIds: { 1: 'rear' },
      },
      {
        x: 1,
        width: 4,
        depth: 2,
        storeys: 1,
        frontTypes: [['none', 'none']],
        rearTypes: [['none', 'none']],
        westTypes: [['Window']],
        eastTypes: [['Window']],
      },
    ],
    additionalWalls: [
      wall('Stone', '1m', 2, 0, Math.PI, 'north', 0),
      wall('Stone', 'DoorArch', 4, 0, Math.PI, 'north', 0, 'main'),
      wall('Stone', '1m', 5, 0, Math.PI, 'north', 0),
    ],
    additionalModules: [0, 3].flatMap((y) =>
      [
        [0, 2, 0],
        [6, 2, Math.PI / 2],
        [6, 10, Math.PI],
        [0, 10, -Math.PI / 2],
      ].map(([x, z, angle]) => ({
        source: 'HF_Mod_Wall_Stone_Corner_Quoin_01',
        position: [x, y, z],
        angle,
        layer: 'ground',
      }))
    ),
  },
  cityInn: {
    ...common,
    version: 'hearthfold-city-inn-v1',
    name: 'City Inn',
    length: 14,
    width: 10,
    storeys: 3,
    heightFeet: 45,
    ground: 'Stone',
    upper: 'Timber',
    covering: 'Tile',
    interiors: [
      { cols: 15, rows: 11 },
      { cols: 7, rows: 11 },
      { cols: 7, rows: 11 },
    ],
    assemblies: [
      {
        x: 4,
        width: 6,
        depth: 10,
        storeys: 3,
        frontTypes: [
          ['Window', 'Door', 'Window'],
          ['2m', 'Oriel', '2m'],
          ['Window', 'Window', '2m'],
        ],
        rearTypes: [
          ['Window', 'Door', 'Window'],
          ['Window', 'Window', 'Window'],
          ['Window', 'Window', 'Window'],
        ],
        westTypes: [
          ['none', 'none', '2m', 'Window', '2m'],
          ['2m', 'Window', '2m', 'Window', '2m'],
          ['2m', 'Window', '2m', 'Window', '2m'],
        ],
        eastTypes: [
          ['none', 'none', '2m', 'Window', '2m'],
          ['2m', 'Window', '2m', 'Window', '2m'],
          ['2m', 'Window', '2m', 'Window', '2m'],
        ],
        frontDoorIds: { 1: 'main' },
        rearDoorIds: { 1: 'rear' },
      },
      {
        width: 4,
        depth: 4,
        storeys: 1,
        ground: 'Plaster',
        upper: 'Plaster',
        covering: 'Slate',
        east: false,
        frontTypes: [['Window', 'Window']],
        rearTypes: [['Window', 'Window']],
      },
      {
        x: 10,
        width: 4,
        depth: 4,
        storeys: 1,
        ground: 'Brick',
        upper: 'Brick',
        covering: 'Slate',
        west: false,
        frontTypes: [['Window', 'Window']],
        rearTypes: [['2m', 'Door']],
        rearDoorIds: { 1: 'kitchen' },
      },
    ],
    additionalModules: chimney(13, 2.5, 3, 7),
  },
  cityTavern: {
    ...common,
    version: 'hearthfold-city-tavern-v1',
    name: 'City Tavern',
    length: 10,
    width: 8,
    storeys: 2,
    heightFeet: 40,
    ground: 'Stone',
    upper: 'Timber',
    covering: 'Tile',
    interiors: [
      { cols: 11, rows: 9 },
      { cols: 7, rows: 9 },
    ],
    assemblies: [
      {
        x: 4,
        width: 6,
        depth: 8,
        storeys: 2,
        frontTypes: [
          ['Window', 'DoorArch', 'Window'],
          ['Oriel', 'Window', '2m'],
        ],
        rearTypes: [
          ['Door', '2m', '2m'],
          ['2m', 'Window', '2m'],
        ],
        westTypes: [
          ['none', 'none', 'none', 'none'],
          ['2m', 'Window', '2m', 'Window'],
        ],
        frontDoorIds: { 1: 'main' },
        rearDoorIds: { 0: 'rear' },
      },
      {
        width: 4,
        depth: 8,
        storeys: 1,
        ground: 'Plaster',
        upper: 'Plaster',
        covering: 'Slate',
        east: false,
        frontTypes: [['Window', 'Window']],
        rearTypes: [['Window', 'Door']],
        westTypes: [['2m', '2m', '2m', '2m']],
        rearDoorIds: { 1: 'annex' },
      },
    ],
    additionalModules: chimney(3.3, 7.4, 3, 7),
  },
};

export const HEARTHFOLD_CITY_HOSPITALITY = Object.freeze(
  Object.fromEntries(
    Object.entries(definitions).map(([kind, definition]) => [
      kind,
      composeHearthfoldCityBuilding(
        kind,
        {
          ...definition,
          interiorWindowLayouts: HEARTHFOLD_HOSPITALITY_WINDOW_LAYOUTS[kind],
        },
        HEARTHFOLD_HOSPITALITY_SOURCE_MODELS
      ),
    ])
  )
);
