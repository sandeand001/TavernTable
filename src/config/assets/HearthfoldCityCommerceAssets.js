import { composeHearthfoldCityBuilding } from './HearthfoldCityAssets.js';
import { HEARTHFOLD_COMMERCE_SOURCE_MODELS } from './HearthfoldCommerceAssets.js';

const arch = Object.freeze({
  center: 1,
  width: 1.055,
  sill: 0,
  height: 2.0275,
  outline: Object.freeze(
    [
      [0.4725, 0],
      [1.5275, 0],
      [1.5275, 1.505],
      [1.525, 1.555],
      [1.5175, 1.605],
      [1.505, 1.655],
      [1.485, 1.705],
      [1.4625, 1.755],
      [1.43, 1.805],
      [1.39, 1.855],
      [1.34, 1.905],
      [1.27, 1.955],
      [1.155, 2.005],
      [1, 2.0275],
      [0.845, 2.005],
      [0.73, 1.955],
      [0.66, 1.905],
      [0.61, 1.855],
      [0.57, 1.805],
      [0.5375, 1.755],
      [0.515, 1.705],
      [0.495, 1.655],
      [0.4825, 1.605],
      [0.475, 1.555],
      [0.4725, 1.505],
    ].map(Object.freeze)
  ),
});
const apertures = Object.freeze({
  DoorArch: arch,
  Shopfront: Object.freeze({
    center: 0.93,
    width: 1.455,
    sill: 0.8625,
    height: 1.435,
    maxCreatureSize: 'small',
    interiorModelKey: 'hearthfold-commerce-interior-shop-window',
  }),
});
export { apertures as HEARTHFOLD_CITY_APERTURES };
const common = {
  floorMetres: 0,
  floorOffset: 0.017,
  foundationMetres: -0.5,
  chimneys: false,
  apertures,
};
const definitions = {
  marketHall: {
    ...common,
    version: 'hearthfold-city-market-hall-v1',
    name: 'City Market Hall',
    length: 6,
    width: 14,
    storeys: 1,
    wallHeightMetres: 6,
    heightFeet: 30,
    ground: 'Stone',
    upper: 'Timber',
    covering: 'Tile',
    axis: 'depth',
    interiors: [{ cols: 7, rows: 13 }],
    windowAlong: { '0:west:0:7.5': 2.5 },
    assemblies: [
      {
        width: 6,
        depth: 14,
        storeys: 1,
        wallStoreys: 2,
        floorAtEachLevel: false,
        arcades: true,
        frontTypes: [
          ['Window', 'DoorArch', 'Window'],
          ['Window', 'Window', 'Window'],
        ],
        rearTypes: [
          ['2m', 'DoorArch', '2m'],
          ['Window', 'Window', 'Window'],
        ],
        frontDoorIds: { 1: 'main' },
        rearDoorIds: { 1: 'rear' },
      },
    ],
  },
  apothecary: {
    ...common,
    version: 'hearthfold-city-apothecary-v1',
    name: 'City Apothecary',
    length: 6,
    width: 8,
    storeys: 2,
    heightFeet: 30,
    ground: 'Stone',
    upper: 'Plaster',
    covering: 'Slate',
    axis: 'width',
    compoundingWing: true,
    interiors: [
      { cols: 7, rows: 9 },
      { cols: 7, rows: 5 },
    ],
    windowAlong: {
      '0:north:20:7.5': 2.5,
      '0:north:0:17.5': 22.5,
      '0:west:10:7.5': 12.5,
      '1:west:0:7.5': 17.5,
      '1:east:35:7.5': 22.5,
    },
    assemblies: [
      {
        width: 6,
        depth: 4,
        storeys: 2,
        frontTypes: [
          ['Shopfront', 'DoorArch', 'Shopfront'],
          ['Oriel', 'Window', 'Window'],
        ],
        rearTypes: [
          ['none', 'none', 'Window'],
          ['Window', 'Window', 'Window'],
        ],
        frontDoorIds: { 1: 'main' },
      },
      {
        z: 4,
        width: 4,
        depth: 4,
        storeys: 1,
        omitFront: true,
        ground: 'Stone',
        upper: 'Stone',
        axis: 'depth',
        rearTypes: [['Door', 'Window']],
        rearDoorIds: { 0: 'rear' },
      },
    ],
  },
  butcherShop: {
    ...common,
    version: 'hearthfold-city-butcher-shop-v1',
    name: 'City Butcher Shop',
    length: 8,
    width: 4,
    storeys: 1,
    heightFeet: 20,
    ground: 'Brick',
    upper: 'Brick',
    covering: 'Tile',
    axis: 'width',
    interiors: [{ cols: 8, rows: 5 }],
    assemblies: [
      {
        width: 8,
        depth: 4,
        storeys: 1,
        frontTypes: [['Shopfront', 'Shopfront', 'Door', '2m']],
        rearTypes: [['2m', '2m', 'Door', '2m']],
        frontDoorIds: { 2: 'main' },
        rearDoorIds: { 2: 'rear' },
      },
    ],
  },
  cityTailor: {
    ...common,
    version: 'hearthfold-city-tailor-v1',
    name: 'City Tailor',
    length: 8,
    width: 6,
    storeys: 2,
    heightFeet: 30,
    ground: 'Plaster',
    upper: 'Timber',
    covering: 'Tile',
    axis: 'depth',
    interiors: [
      { cols: 9, rows: 7 },
      { cols: 9, rows: 7 },
    ],
    windowAlong: {
      '0:south:35:37.5': 32.5,
      '0:west:0:17.5': 27.5,
      '0:east:45:17.5': 27.5,
      '0:north:0:27.5': 32.5,
      '1:north:0:37.5': 42.5,
      '1:north:0:27.5': 22.5,
      '1:north:0:17.5': 12.5,
    },
    assemblies: [
      {
        width: 4,
        depth: 6,
        storeys: 2,
        east: false,
        frontTypes: [
          ['Shopfront', 'Door'],
          ['Oriel', 'Window'],
        ],
        rearTypes: [
          ['Window', 'Window'],
          ['Window', 'Window'],
        ],
        frontDoorIds: { 1: 'main' },
      },
      {
        x: 4,
        width: 4,
        depth: 6,
        storeys: 2,
        west: false,
        frontTypes: [
          ['Shopfront', 'Shopfront'],
          ['Window', 'Oriel'],
        ],
        rearTypes: [
          ['Window', 'Door'],
          ['Window', 'Window'],
        ],
        rearDoorIds: { 1: 'rear' },
      },
    ],
  },
};

export const HEARTHFOLD_CITY_COMMERCE = Object.freeze(
  Object.fromEntries(
    Object.entries(definitions).map(([kind, definition]) => [
      kind,
      composeHearthfoldCityBuilding(kind, definition, HEARTHFOLD_COMMERCE_SOURCE_MODELS),
    ])
  )
);
