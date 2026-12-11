import { composeHearthfoldCityBuilding } from './HearthfoldCityAssets.js';
import { HEARTHFOLD_CITY_APERTURES } from './HearthfoldCityCommerceAssets.js';
import {
  HEARTHFOLD_SERVICES_SOURCE_MODELS,
  HEARTHFOLD_SERVICES_WINDOW_LAYOUTS,
} from './HearthfoldServicesAssets.js';

const wall = (family, type, x, y, z, angle, side, normal, options = {}) => ({
  family,
  type,
  position: [x, y, z],
  angle,
  side,
  normal,
  ...options,
});
const chimney = (x, z) => [
  ...Array.from({ length: 4 }, (_, index) => ({
    source: 'HF_Mod_Chimney_Brick_Stack_1m_01',
    position: [x, 3 + index, z],
  })),
  { source: 'HF_Mod_Chimney_Brick_Cap_01', position: [x, 7, z] },
];
const common = {
  floorMetres: 0,
  floorOffset: 0.017,
  foundationMetres: -0.5,
  chimneys: false,
  apertures: HEARTHFOLD_CITY_APERTURES,
  axis: 'depth',
};

const definitions = {
  cityLibrary: {
    ...common,
    version: 'hearthfold-city-library-v1',
    name: 'City Library',
    length: 12,
    width: 12,
    storeys: 2,
    heightFeet: 35,
    ground: 'Stone',
    upper: 'Stone',
    covering: 'Slate',
    interiors: [
      { cols: 13, rows: 13 },
      { cols: 5, rows: 13 },
    ],
    assemblies: [
      {
        width: 4,
        depth: 12,
        storeys: 1,
        east: false,
        frontTypes: [['DoorArch', 'Window']],
        rearTypes: [['Door', 'Window']],
        frontDoorIds: { 0: 'main' },
        rearDoorIds: { 0: 'reading-rear' },
      },
      {
        x: 8,
        width: 4,
        depth: 12,
        storeys: 2,
        upper: 'Plaster',
        west: false,
        frontTypes: [
          ['Window', 'Window'],
          ['Window', 'Window'],
        ],
        rearTypes: [
          ['Window', 'Window'],
          ['Window', 'Window'],
        ],
      },
      {
        x: 4,
        z: 4,
        width: 4,
        depth: 4,
        storeys: 1,
        west: false,
        east: false,
        axis: 'width',
        covering: 'Tile',
        frontTypes: [['Window', 'Window']],
        rearTypes: [['Window', 'Window']],
      },
    ],
    additionalWalls: [
      ...[0, 2, 8, 10].map((z) =>
        wall('Stone', z % 4 === 2 ? 'Window' : '2m', 4, 0, z + 2, Math.PI / 2, 'east', 4)
      ),
      ...[0, 1].flatMap((floor) =>
        (floor ? [0, 2, 4, 6, 8, 10] : [0, 2, 8, 10]).map((z) =>
          wall(
            floor ? 'Plaster' : 'Stone',
            z % 4 === 2 ? 'Window' : '2m',
            8,
            floor * 3,
            z,
            -Math.PI / 2,
            'west',
            8,
            { floor }
          )
        )
      ),
    ],
  },
  citySchool: {
    ...common,
    version: 'hearthfold-city-school-v1',
    name: 'City School',
    length: 12,
    width: 10,
    storeys: 1,
    heightFeet: 30,
    ground: 'Timber',
    upper: 'Timber',
    covering: 'Tile',
    axis: 'width',
    interiors: [{ cols: 13, rows: 11 }],
    assemblies: [
      {
        width: 12,
        depth: 6,
        storeys: 1,
        frontTypes: [['Window', 'Window', 'Door', 'Window', 'Window', 'Window']],
        rearTypes: [['Window', 'Window', 'none', 'none', 'Window', 'Window']],
        frontDoorIds: { 2: 'main' },
      },
      {
        x: 4,
        z: 6,
        width: 4,
        depth: 4,
        storeys: 1,
        omitFront: true,
        axis: 'depth',
        rearTypes: [['Window', 'Door']],
        rearDoorIds: { 1: 'staff-rear' },
      },
    ],
    additionalModules: chimney(4.7, 7.3),
  },
  cityInfirmary: {
    ...common,
    version: 'hearthfold-city-infirmary-v1',
    name: 'City Infirmary',
    length: 10,
    width: 16,
    storeys: 1,
    heightFeet: 35,
    ground: 'Plaster',
    upper: 'Timber',
    covering: 'Tile',
    interiors: [{ cols: 12, rows: 17 }],
    assemblies: [
      {
        width: 4,
        depth: 8,
        storeys: 1,
        east: false,
        frontTypes: [['Door', 'Window']],
        rearTypes: [['Window', 'Window']],
        frontDoorIds: { 0: 'main' },
      },
      {
        x: 4,
        z: 4,
        width: 6,
        depth: 12,
        storeys: 1,
        ground: 'Stone',
        upper: 'Stone',
        covering: 'Slate',
        west: false,
        frontTypes: [['Window', 'DoorArch', 'Window']],
        rearTypes: [['Window', 'Window', 'Window']],
        frontDoorIds: { 1: 'ward' },
      },
    ],
    additionalWalls: [
      ...[0, 2].map((z) => wall('Plaster', '2m', 4, 0, z + 2, Math.PI / 2, 'east', 4)),
      ...[4, 6, 8, 10].map((z) =>
        wall('Stone', z % 4 === 2 ? 'Window' : '2m', 4, 0, 4 + z, -Math.PI / 2, 'west', 4)
      ),
    ],
    additionalModules: chimney(1, 6.7),
  },
  cityBarracks: {
    ...common,
    version: 'hearthfold-city-barracks-v1',
    name: 'City Barracks',
    length: 12,
    width: 12,
    storeys: 2,
    heightFeet: 35,
    ground: 'Stone',
    upper: 'Timber',
    covering: 'Slate',
    axis: 'width',
    interiors: [
      { cols: 13, rows: 13 },
      { cols: 13, rows: 5 },
    ],
    assemblies: [
      {
        width: 12,
        depth: 4,
        storeys: 2,
        frontTypes: [
          ['Window', 'Window', 'Window', 'Window', 'Window', 'Window'],
          ['Window', 'Window', 'Window', 'Window', 'Window', 'Window'],
        ],
        rearTypes: [
          ['none', 'none', 'DoorArch', 'Window', 'none', 'none'],
          ['Window', 'Window', 'Window', 'Window', 'Window', 'Window'],
        ],
        rearDoorIds: { 2: 'main' },
      },
      ...[0, 8].map((x) => ({
        x,
        z: 4,
        width: 4,
        depth: 8,
        storeys: 1,
        omitFront: true,
        axis: 'depth',
        covering: 'Tile',
        west: x === 0,
        east: x !== 0,
        rearTypes: [['Window', 'Window']],
      })),
    ],
    additionalWalls: [0, 8].flatMap((x) =>
      [0, 1, 2, 3].map((index) =>
        wall(
          'Stone',
          index === 2 ? 'Door' : 'Window',
          x === 0 ? 4 : 8,
          0,
          4 + (x === 0 ? index * 2 + 2 : index * 2),
          x === 0 ? Math.PI / 2 : -Math.PI / 2,
          x === 0 ? 'east' : 'west',
          x === 0 ? 4 : 8,
          { doorId: x === 0 ? 'armoury-court' : 'kitchen-court' }
        )
      )
    ),
    additionalModules: chimney(10, 9.5),
  },
};

export const HEARTHFOLD_CITY_SERVICES = Object.freeze(
  Object.fromEntries(
    Object.entries(definitions).map(([kind, definition]) => [
      kind,
      composeHearthfoldCityBuilding(
        kind,
        {
          ...definition,
          interiorWindowLayouts: HEARTHFOLD_SERVICES_WINDOW_LAYOUTS[kind],
        },
        HEARTHFOLD_SERVICES_SOURCE_MODELS
      ),
    ])
  )
);
