import { composeHearthfoldCityBuilding } from './HearthfoldCityAssets.js';
import { HEARTHFOLD_CITY_APERTURES } from './HearthfoldCityCommerceAssets.js';
import { HEARTHFOLD_CRAFT_SOURCE_MODELS } from './HearthfoldCraftAssets.js';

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
};

const definitions = {
  cityJeweler: {
    ...common,
    version: 'hearthfold-city-jeweler-v1',
    name: 'City Jeweler',
    length: 6,
    width: 6,
    storeys: 2,
    heightFeet: 35,
    ground: 'Stone',
    upper: 'Stone',
    covering: 'Slate',
    axis: 'depth',
    interiors: [
      { cols: 7, rows: 7 },
      { cols: 7, rows: 7 },
    ],
    windowAlong: { '0:north:0:17.5': 12.5 },
    assemblies: [
      {
        width: 6,
        depth: 6,
        storeys: 2,
        frontTypes: [
          ['Shopfront', 'Door', 'Shopfront'],
          ['Oriel', 'Window', 'Window'],
        ],
        rearTypes: [
          ['Window', 'Window', 'Door'],
          ['Window', 'Window', 'Window'],
        ],
        frontDoorIds: { 1: 'main' },
        rearDoorIds: { 2: 'rear' },
      },
    ],
    additionalModules: [
      ...[
        [0, 0, 0],
        [6, 0, Math.PI / 2],
        [6, 6, Math.PI],
        [0, 6, -Math.PI / 2],
      ].flatMap(([x, z, angle]) =>
        [0, 3].map((y) => ({
          source: 'HF_Mod_Wall_Stone_Corner_Quoin_01',
          position: [x, y, z],
          angle,
          layer: 'ground',
        }))
      ),
      ...chimney(5.2, 4.8, 6, 9),
    ],
  },
  cityBakery: {
    ...common,
    version: 'hearthfold-city-bakery-v1',
    name: 'City Bakery',
    length: 8,
    width: 8,
    storeys: 1,
    heightFeet: 25,
    ground: 'Brick',
    upper: 'Brick',
    covering: 'Tile',
    axis: 'width',
    interiors: [{ cols: 9, rows: 9 }],
    interiorProjection: {
      x: [
        [0, 0],
        [2, 12.5],
        [6, 32.5],
        [8, 45],
      ],
      z: [
        [0, 0],
        [4, 25],
        [8, 45],
      ],
    },
    windowAlong: {
      '0:east:32.5:7.5': 12.5,
      '0:west:12.5:7.5': 12.5,
    },
    assemblies: [
      {
        width: 8,
        depth: 4,
        storeys: 1,
        frontTypes: [['Shopfront', 'Door', 'Shopfront', '2m']],
        rearTypes: [['Window', 'none', 'none', 'Window']],
        frontDoorIds: { 1: 'main' },
      },
      {
        x: 2,
        z: 4,
        width: 4,
        depth: 4,
        storeys: 1,
        omitFront: true,
        axis: 'depth',
        rearTypes: [['Door', '2m']],
        rearDoorIds: { 0: 'rear' },
      },
    ],
    additionalModules: [
      { source: 'HF_Mod_Wall_Brick_Gable_4m_01', position: [6, 3, 4], angle: Math.PI },
      ...chimney(3.05, 6.8, 3, 6),
      ...chimney(4.95, 6.8, 3, 6),
    ],
  },
  citySmithy: {
    ...common,
    version: 'hearthfold-city-smithy-v1',
    name: 'City Smithy',
    length: 10,
    width: 8,
    storeys: 1,
    nativeInterior: true,
    heightFeet: 30,
    ground: 'Brick',
    upper: 'Stone',
    covering: 'Slate',
    axis: 'depth',
    interiors: [{ cols: 7, rows: 6 }],
    assemblies: [
      {
        width: 6,
        depth: 8,
        storeys: 1,
        frontFamily: 'Stone',
        frontTypes: [['DoorArch', 'DoorArch', 'DoorArch']],
        rearTypes: [['2m', '2m', '2m']],
        westTypes: [['2m', 'Window', 'Window', '2m']],
        eastTypes: [['none', 'none', '2m', '2m']],
        frontDoorIds: { 0: 'forge-east', 1: 'main', 2: 'forge-west' },
      },
      {
        x: 6,
        width: 4,
        depth: 4,
        storeys: 1,
        west: false,
        ground: 'Brick',
        upper: 'Brick',
        axis: 'depth',
        covering: 'Tile',
        eastTypes: [['2m', '2m']],
        frontTypes: [['Shopfront', 'Door']],
        rearTypes: [['2m', 'Door']],
        frontDoorIds: { 1: 'sales' },
        rearDoorIds: { 1: 'receiving' },
      },
    ],
    additionalModules: [...chimney(1.7, 7.2, 3, 7), ...chimney(5, 7.1, 3, 7)],
  },
  cityCarpenter: {
    ...common,
    version: 'hearthfold-city-carpenter-v1',
    name: 'City Carpenter',
    length: 8,
    width: 10,
    storeys: 2,
    heightFeet: 30,
    ground: 'Timber',
    upper: 'Timber',
    covering: 'Slate',
    axis: 'depth',
    interiors: [
      { cols: 9, rows: 11 },
      { cols: 5, rows: 5 },
    ],
    windowAlong: {
      '0:north:0:27.5': 32.5,
      '0:east:45:12.5': 17.5,
      '0:south:55:37.5': 32.5,
      '1:south:25:17.5': 22.5,
    },
    interiorProjection: {
      x: [
        [0, 0],
        [4, 25],
        [8, 45],
      ],
      z: [
        [0, 0],
        [4, 25],
        [10, 55],
      ],
      upper: {
        x: [
          [0, 0],
          [4, 25],
        ],
        z: [
          [0, 0],
          [4, 25],
        ],
      },
    },
    assemblies: [
      {
        width: 4,
        depth: 4,
        storeys: 2,
        frontTypes: [
          ['Window', 'Door'],
          ['Window', 'Window'],
        ],
        rearTypes: [
          ['none', 'none'],
          ['2m', '2m'],
        ],
        frontDoorIds: { 1: 'main' },
      },
      {
        z: 4,
        width: 8,
        depth: 6,
        storeys: 1,
        axis: 'width',
        covering: 'Tile',
        frontTypes: [['none', 'none', 'DoorBarn', 'none']],
        rearTypes: [['Door', 'Window', 'Window', 'Window']],
        frontDoorIds: { 2: 'loading' },
        rearDoorIds: { 0: 'rear' },
      },
    ],
  },
};

export const HEARTHFOLD_CITY_CRAFTS = Object.freeze(
  Object.fromEntries(
    Object.entries(definitions).map(([kind, definition]) => [
      kind,
      composeHearthfoldCityBuilding(kind, definition, HEARTHFOLD_CRAFT_SOURCE_MODELS),
    ])
  )
);
