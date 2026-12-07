import { composeHearthfoldCityBuilding } from './HearthfoldCityAssets.js';
import { HEARTHFOLD_CITY_APERTURES } from './HearthfoldCityCommerceAssets.js';
import {
  HEARTHFOLD_CIVIC_SOURCE_MODELS,
  HEARTHFOLD_CIVIC_WINDOW_LAYOUTS,
  HEARTHFOLD_CIVIC_TEMPLE_MODULES,
  HEARTHFOLD_CIVIC_COURT_PORCH_MODULES,
} from './HearthfoldCivicAssets.js';

const wall = (family, type, x, y, z, angle, side, normal, doorId) => ({
  family,
  type,
  position: [x, y, z],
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
  apertures: HEARTHFOLD_CITY_APERTURES,
  axis: 'depth',
};

function temple() {
  const volumes = [
    { name: 'nave-floor', min: [4, 0, 0], max: [12, 0.21, 16] },
    { name: 'transept-floor', min: [0, 0, 4], max: [16, 0.21, 12] },
  ];
  const windows = [];
  const point = ([x, y, z], [px, py, pz], angle) => [
    px + x * Math.cos(angle) + z * Math.sin(angle),
    py + y,
    pz - x * Math.sin(angle) + z * Math.cos(angle),
  ];
  const bounds = (min, max, position, angle) => {
    const corners = [min[0], max[0]].flatMap((x) =>
      [min[2], max[2]].map((z) => point([x, min[1], z], position, angle))
    );
    return {
      min: [
        Math.min(...corners.map((p) => p[0])),
        position[1] + min[1],
        Math.min(...corners.map((p) => p[2])),
      ],
      max: [
        Math.max(...corners.map((p) => p[0])),
        position[1] + max[1],
        Math.max(...corners.map((p) => p[2])),
      ],
    };
  };
  const box = (name, min, max, position, angle, subtract = false) =>
    volumes.push({ name, subtract, ...bounds(min, max, position, angle) });
  const pane = (position, angle, offset, width, sill, height) => {
    const at = point([offset, 0, 0.4], position, angle);
    const dx = Math.sin(angle),
      dz = Math.cos(angle);
    windows.push({
      floor: 0,
      side: Math.abs(dx) > 0.5 ? (dx > 0 ? 'west' : 'east') : dz > 0 ? 'north' : 'south',
      x: 8 - at[0],
      z: 8 - at[2],
      width,
      sill,
      height,
      thickness: 0.8,
      maxCreatureSize: 'small',
      interiorModelKey: 'hearthfold-city-interior-window',
    });
    box(
      `pane-${windows.length}`,
      [offset - width / 2, sill, -0.8],
      [offset + width / 2, sill + height, 0.8],
      position,
      angle,
      true
    );
  };
  const modules = HEARTHFOLD_CIVIC_TEMPLE_MODULES.map((module) => {
    const { source, position, angle } = module;
    if (source.includes('_Wall_')) {
      box(`wall-${volumes.length}`, [-2, 0, -0.4], [2, 5, 0.4], position, angle);
      if (source.includes('_Window_')) pane(position, angle, 0, 1.3, 1.07, 2.815101556777954);
      else box('main-door', [-1.04, 0.2725, -0.9], [1.04, 2.3725, 0.9], position, angle, true);
    } else if (source.includes('_Gable_')) {
      box(`end-wall-${volumes.length}`, [-4, 0, -0.4], [4, 5, 0.4], position, angle);
      for (const offset of [-2.15, 2.15]) pane(position, angle, offset, 0.58, 1.35, 2.12680044);
    }
    if (source === 'HF_Tmp_Chapel_Wall_Door_01')
      return { ...module, modelKey: 'hearthfold-chapel-door-frame' };
    if (source === 'HF_Tmp_Chapel_Corner_Buttress_01')
      return {
        ...module,
        modelKey: 'hearthfold-chapel-buttress',
        angle: angle - Math.PI / 2,
        bounds: {
          min: [-0.8199999928474426, 0, -0.4599999785423279],
          max: [0.4599999785423279, 5, 0.8199999928474426],
        },
      };
    return module;
  });
  const entranceSteps = [
    { min: [-1.68, 0, 1.57], max: [1.68, 0.070359, 2] },
    { min: [-1.48, 0, 1.15], max: [1.48, 0.133119, 1.57] },
    { min: [-1.28, 0, 0.5], max: [1.28, 0.203536, 1.15] },
    { min: [-1.04, 0, -0.4], max: [1.04, 0.2725, 0.672] },
  ].map((step) => {
    const at = bounds(step.min, step.max, [4, 0, 2], -Math.PI / 2);
    return {
      min: [8 - at.max[0], at.min[1], 8 - at.max[2]],
      max: [8 - at.min[0], at.max[1], 8 - at.min[2]],
    };
  });
  for (const [left, right] of [
    [-2.440718650817871, -1.75],
    [1.75, 2.449589252471924],
  ])
    box(`entrance-side-${left}`, [left, 0, 0.4955], [right, 1.25, 2.6], [4, 0, 2], -Math.PI / 2);
  const roof = (name, x0, x1, z0, z1, alongX) => {
    const eave = 5,
      peak = 11.568921089172363;
    const vertices = [
      [x0, eave, z0],
      [x1, eave, z0],
      [x1, eave, z1],
      [x0, eave, z1],
      ...(alongX
        ? [
            [x0, peak, (z0 + z1) / 2],
            [x1, peak, (z0 + z1) / 2],
          ]
        : [
            [(x0 + x1) / 2, peak, z0],
            [(x0 + x1) / 2, peak, z1],
          ]),
    ];
    volumes.push({
      name,
      min: [x0, eave, z0],
      max: [x1, peak, z1],
      layer: 'roof',
      shape: {
        kind: 'polyhedron',
        vertices,
        faces: alongX
          ? [
              [0, 3, 2, 1],
              [0, 1, 5, 4],
              [3, 4, 5, 2],
              [0, 4, 3],
              [1, 2, 5],
            ]
          : [
              [0, 3, 2, 1],
              [0, 4, 5, 3],
              [1, 2, 5, 4],
              [0, 1, 4],
              [3, 5, 2],
            ],
      },
    });
  };
  roof('nave-roof', 3.074, 12.926, -0.2, 16.2, false);
  roof('transept-roof', -0.2, 16.2, 3.074, 12.926, true);
  return {
    ...common,
    version: 'hearthfold-city-temple-v1',
    name: 'City Temple',
    length: 16,
    width: 16,
    storeys: 1,
    heightFeet: 40,
    floorMetres: 0.21,
    wallHeightMetres: 4.79,
    wallThicknessMetres: 0.8,
    interiorWallHeightFeet: { 0: 50 / 3 },
    interiors: [{ cols: 13, rows: 17 }],
    assemblies: [],
    additionalModules: modules,
    additionalVolumes: volumes,
    nativeWindows: windows,
    sourceEntranceSteps: { main: entranceSteps },
    nativeDoors: [
      {
        id: 'main',
        side: 'east',
        floor: 0,
        u: 0.875,
        widthFeet: 2.08 / 0.3,
        heightFeet: 7,
        point: { x: 4.25, y: 0.2725, z: 6 },
      },
    ],
  };
}

const definitions = {
  guildhall: {
    ...common,
    version: 'hearthfold-guildhall-v1',
    name: 'Guildhall',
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
          ['Window', 'Window', 'DoorArch', 'Window', 'Window', 'Window'],
          ['Window', 'Window', '2m', 'Window', 'Window', 'Window'],
        ],
        rearTypes: [
          ['Window', 'none', 'none', 'none', 'none', 'Window'],
          ['Window', 'Window', 'Window', 'Window', 'Window', 'Window'],
        ],
        frontDoorIds: { 2: 'main' },
      },
      {
        x: 3,
        z: 4,
        width: 6,
        depth: 8,
        storeys: 1,
        omitFront: true,
        ground: 'Timber',
        upper: 'Timber',
        covering: 'Tile',
        axis: 'depth',
        rearTypes: [['Door', 'Window', 'Window']],
        rearDoorIds: { 0: 'assembly-rear' },
      },
    ],
    additionalWalls: [2, 9].map((x) => wall('Stone', '1m', x, 0, 4, 0, 'south', 4)),
    additionalModules: chimney(8.2, 10.6, 3, 7),
  },
  townHall: {
    ...common,
    version: 'hearthfold-town-hall-v1',
    name: 'Town Hall',
    length: 10,
    width: 12,
    storeys: 2,
    heightFeet: 45,
    ground: 'Brick',
    upper: 'Brick',
    covering: 'Tile',
    interiors: [
      { cols: 12, rows: 13 },
      { cols: 5, rows: 7 },
    ],
    interiorWallHeightFeet: { 0: 20, 1: 10 },
    interiorWallHeightZones: {
      0: [{ xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 35, heightFeet: 10 }],
    },
    assemblies: [
      {
        width: 6,
        depth: 12,
        storeys: 1,
        wallStoreys: 2,
        floorAtEachLevel: false,
        east: false,
        frontFamily: ['Stone', 'Brick'],
        frontTypes: [
          ['Window', 'DoorArch', 'Window'],
          ['Window', 'Window', 'Window'],
        ],
        rearTypes: [
          ['Door', 'Window', 'Window'],
          ['Window', 'Window', 'Window'],
        ],
        frontDoorIds: { 1: 'main' },
        rearDoorIds: { 0: 'hall-rear' },
      },
      {
        x: 6,
        z: 6,
        width: 4,
        depth: 6,
        storeys: 2,
        ground: 'Stone',
        upper: 'Stone',
        covering: 'Slate',
        west: false,
        frontTypes: [
          ['Window', 'Door'],
          ['Window', 'Window'],
        ],
        rearTypes: [
          ['Window', 'Window'],
          ['Window', 'Window'],
        ],
        frontDoorIds: { 1: 'office' },
      },
    ],
    additionalWalls: [0, 3].flatMap((y) =>
      [0, 2, 4].map((z) =>
        wall('Brick', z === 2 ? 'Window' : '2m', 6, y, z + 2, Math.PI / 2, 'east', 6)
      )
    ),
    additionalModules: chimney(1.4, 10.9, 6, 10),
  },
  courthouse: {
    ...common,
    version: 'hearthfold-courthouse-v1',
    name: 'Courthouse',
    length: 14,
    width: 10,
    storeys: 2,
    heightFeet: 35,
    ground: 'Stone',
    upper: 'Stone',
    covering: 'Slate',
    interiors: [
      { cols: 15, rows: 11 },
      { cols: 4, rows: 6 },
    ],
    assemblies: [
      {
        width: 4,
        depth: 6,
        storeys: 1,
        ground: 'Plaster',
        upper: 'Plaster',
        east: false,
        frontTypes: [['Window', 'Door']],
        rearTypes: [['Window', 'Window']],
        frontDoorIds: { 1: 'waiting' },
      },
      {
        x: 10,
        width: 4,
        depth: 6,
        storeys: 2,
        west: false,
        frontTypes: [
          ['Window', 'Door'],
          ['Window', 'Window'],
        ],
        rearTypes: [
          ['Window', 'Window'],
          ['Window', 'Window'],
        ],
        frontDoorIds: { 1: 'records' },
      },
      {
        x: 4,
        z: 4,
        width: 6,
        depth: 6,
        storeys: 1,
        west: false,
        east: false,
        frontTypes: [['Window', 'DoorArch', 'Window']],
        rearTypes: [['Window', 'Window', 'Window']],
        frontDoorIds: { 1: 'main' },
      },
    ],
    additionalWalls: [
      ...[0, 2].map((z) => wall('Plaster', '2m', 4, 0, z + 2, Math.PI / 2, 'east', 4)),
      ...[0, 3].flatMap((y) =>
        (y ? [0, 2, 4] : [0, 2]).map((z) => wall('Stone', '2m', 10, y, z, -Math.PI / 2, 'west', 10))
      ),
      ...[2, 4].flatMap((z) => [
        wall('Stone', z === 2 ? 'Window' : '2m', 4, 0, 4 + z, -Math.PI / 2, 'west', 4),
        wall('Stone', z === 2 ? 'Window' : '2m', 10, 0, 6 + z, Math.PI / 2, 'east', 10),
      ]),
      ...[6, 8, 10].map((x) => ({
        ...wall('Stone', 'DoorArch', x, 0, 2, Math.PI, 'north', 2),
        external: false,
      })),
    ],
    additionalModules: HEARTHFOLD_CIVIC_COURT_PORCH_MODULES,
    additionalVolumes: [
      {
        name: 'forecourt-roof',
        min: [3.6, 3, 1.6],
        max: [10.4, 6.15, 4.4],
        layer: 'roof',
        shape: {
          kind: 'polyhedron',
          vertices: [
            [3.6, 3, 1.6],
            [10.4, 3, 1.6],
            [10.4, 3, 4.4],
            [3.6, 3, 4.4],
            [7, 6.15, 1.6],
            [7, 6.15, 4.4],
          ],
          faces: [
            [0, 3, 2, 1],
            [0, 4, 5, 3],
            [1, 2, 5, 4],
            [0, 1, 4],
            [3, 5, 2],
          ],
        },
      },
    ],
  },
  cityTemple: temple(),
};

export const HEARTHFOLD_CITY_CIVIC = Object.freeze(
  Object.fromEntries(
    Object.entries(definitions).map(([kind, definition]) => [
      kind,
      composeHearthfoldCityBuilding(
        kind,
        {
          ...definition,
          interiorWindowLayouts: HEARTHFOLD_CIVIC_WINDOW_LAYOUTS[kind],
        },
        HEARTHFOLD_CIVIC_SOURCE_MODELS
      ),
    ])
  )
);
