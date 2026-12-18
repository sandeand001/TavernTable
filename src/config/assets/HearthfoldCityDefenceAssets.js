import { composeHearthfoldCityBuilding } from './HearthfoldCityAssets.js';
import { HEARTHFOLD_CITY_APERTURES } from './HearthfoldCityCommerceAssets.js';
import {
  HEARTHFOLD_DEFENCE_EXTERIORS,
  HEARTHFOLD_DEFENCE_SOURCE_MODELS,
  HEARTHFOLD_DEFENCE_FITTING_SOLIDS,
  HEARTHFOLD_DEFENCE_WINDOW_LAYOUTS,
} from './HearthfoldDefenceAssets.js';

const feet = (metres) => metres / 0.3;
const guardUpperWindow = (side, z) => {
  const layout = HEARTHFOLD_DEFENCE_WINDOW_LAYOUTS.cityGuardhouse[1].find(
    (part) => part.side === side
  );
  if (!layout)
    throw new Error('Each native tower window requires its approved interior representation');
  return {
    ...layout,
    floor: 1,
    x: 0,
    z,
    width: 0.82,
    sill: 5.45,
    height: 1.83,
    thickness: 0.55,
    maxCreatureSize: 'small',
  };
};
const box = (name, min, max, options = {}) => ({ name, min, max, ...options });
export const HEARTHFOLD_PORTCULLIS_BARS = [
  ...Array.from({ length: 7 }, (_, index) => {
    const x = -1.66 + (index * 3.32) / 6;
    return { min: [x - 0.075, 0, -0.015], max: [x + 0.075, 4.38, 0.115] };
  }),
  ...Array.from({ length: 9 }, (_, index) => ({
    min: [-1.75, 0.36 + index * 0.485, -0.095],
    max: [1.75, 0.48 + index * 0.485, 0.015],
  })),
  { min: [-1.75, 4.3, -0.115], max: [1.75, 4.5, 0.115] },
];
const nativeDoor = (id, side, point, width, height, floor = 0, extent = 1) => ({
  id,
  side,
  floor,
  point,
  u: 0.5 + (['north', 'south'].includes(side) ? point.x : point.z) / extent,
  widthFeet: feet(width),
  heightFeet: feet(height),
});
const modularWall = (part) =>
  /^HF_Mod_Wall_(?:Stone|Timber)_(?:2m|CloseStud_2m|Door_2m|DoorArch_2m|Window_2m)_01$/.test(
    part.source
  );
const walls = (kind) =>
  HEARTHFOLD_DEFENCE_EXTERIORS[kind].filter(modularWall).map((part, index) => {
    const match = part.source.match(/^HF_Mod_Wall_(Stone|Timber)_(.+)_01$/);
    const type = match[2].replace(/_2m$/, '').replace('CloseStud', '2m');
    const horizontal = Math.abs(Math.cos(part.angle)) > 0.5;
    const side = horizontal
      ? Math.cos(part.angle) > 0
        ? 'south'
        : 'north'
      : Math.sin(part.angle) > 0
        ? 'east'
        : 'west';
    return {
      family: match[1],
      type,
      position: part.position,
      angle: part.angle,
      side,
      normal: part.position[horizontal ? 2 : 0],
      doorId: kind === 'cityGuardhouse' ? 'main' : `service-${index}`,
    };
  });
const modules = (kind) =>
  HEARTHFOLD_DEFENCE_EXTERIORS[kind]
    .filter((part) => !modularWall(part))
    .map((part) => ({
      ...part,
      layer: /Roof/.test(part.source) ? 'roof' : /Floor/.test(part.source) ? 'floor' : 'ground',
    }));
const fittingVolumes = (kind) =>
  HEARTHFOLD_DEFENCE_EXTERIORS[kind].flatMap((part, index) =>
    (HEARTHFOLD_DEFENCE_FITTING_SOLIDS[part.source] ?? []).map((solid, component) => {
      const transform = ([x, y, z]) => [
        part.position[0] + x * Math.cos(part.angle) + z * Math.sin(part.angle),
        part.position[1] + y,
        part.position[2] - x * Math.sin(part.angle) + z * Math.cos(part.angle),
      ];
      const count = solid.points.length;
      const vertices = [solid.min[1], solid.max[1]].flatMap((y) =>
        solid.points.map(([x, z]) => transform([x, y, z]))
      );
      return box(
        `fitting-${index}-${component}`,
        [0, 1, 2].map((axis) => Math.min(...vertices.map((point) => point[axis]))),
        [0, 1, 2].map((axis) => Math.max(...vertices.map((point) => point[axis]))),
        {
          shape: {
            kind: 'polyhedron',
            vertices,
            faces: [
              Array.from({ length: count }, (_, index) => count - index - 1),
              Array.from({ length: count }, (_, index) => index + count),
              ...solid.points.map((_, index) => [
                index,
                (index + 1) % count,
                ((index + 1) % count) + count,
                index + count,
              ]),
            ],
          },
        }
      );
    })
  );
const pyramid = (name, x, y, z, half, rise) =>
  box(name, [x - half, y, z - half], [x + half, y + rise, z + half], {
    layer: 'roof',
    shape: {
      kind: 'polyhedron',
      vertices: [
        [x - half, y, z - half],
        [x + half, y, z - half],
        [x + half, y, z + half],
        [x - half, y, z + half],
        [x, y + rise, z],
      ],
      faces: [
        [3, 2, 1, 0],
        [0, 1, 4],
        [1, 2, 4],
        [2, 3, 4],
        [3, 0, 4],
      ],
    },
  });
const roofSlope = (name, along0, along1, cross0, cross1, y0, y1, axis = 'x') => {
  const vertices = [along0, along1]
    .flatMap((along) => [
      [along, y0, cross0],
      [along, y1, cross1],
      [along, y1 + 0.12, cross1],
      [along, y0 + 0.12, cross0],
    ])
    .map(([along, y, cross]) => (axis === 'x' ? [along, y, cross] : [cross, y, along]));
  return box(
    name,
    [
      Math.min(...vertices.map((p) => p[0])),
      Math.min(y0, y1),
      Math.min(...vertices.map((p) => p[2])),
    ],
    [
      Math.max(...vertices.map((p) => p[0])),
      Math.max(y0, y1) + 0.12,
      Math.max(...vertices.map((p) => p[2])),
    ],
    {
      layer: 'roof',
      shape: {
        kind: 'polyhedron',
        vertices,
        faces: [
          [3, 2, 1, 0],
          [4, 5, 6, 7],
          [0, 1, 5, 4],
          [1, 2, 6, 5],
          [2, 3, 7, 6],
          [3, 0, 4, 7],
        ],
      },
    }
  );
};
const guardVolumes = [
  box('hall-floor', [0, 0.15, 0], [8, 0.2, 4], { layer: 'floor' }),
  box('tower-floor', [2.05, 0.05, 4.72], [5.95, 0.2, 8.62], { layer: 'floor' }),
  box('tower-upper-floor', [2.07, 3.8, 4.59], [5.93, 4.04, 8.75], { layer: 'floor' }),
  box('tower-west', [1.5, 0, 4.17], [2.05, 8, 9.17]),
  box('tower-east', [5.95, 0, 4.17], [6.5, 8, 9.17]),
  box('tower-front', [2.05, 0, 4.17], [5.95, 8, 4.72]),
  box('tower-back', [2.05, 0, 8.62], [5.95, 8, 9.17]),
  box('tower-front-arch', [3.4, 0.2, 3.9], [4.6, 3.2, 4.8], { subtract: true }),
  roofSlope('hall-roof-front', 0, 8, 0, 2, 3.2, 5.2),
  roofSlope('hall-roof-rear', 0, 8, 2, 4, 5.2, 3.2),
  pyramid('tower-roof', 4, 8, 6.67, 3.165, 3.6),
];

const gateVolumes = [
  box('road-floor', [5.85, 0.05, 0.1], [9.55, 0.2, 8.05], { layer: 'floor' }),
  box('west-room-floor', [1.8, 0.05, 0.17], [5.85, 0.2, 7.97], { layer: 'floor' }),
  box('east-room-floor', [9.55, 0.05, 0.17], [13.6, 0.2, 7.97], { layer: 'floor' }),
  box('vault-top', [5.5, 6, 0.1], [9.9, 8.085, 8.07], { layer: 'floor' }),
  box('west-road-wall', [5.5, 0.2, 0.1], [5.9, 8.2, 8.07]),
  box('east-road-wall', [9.5, 0.2, 0.1], [9.9, 8.2, 8.07]),
  box('west-front-wall', [1.7, 0.2, 0.1], [5.5, 8.2, 0.4]),
  box('east-front-wall', [9.9, 0.2, 0.1], [13.7, 8.2, 0.4]),
  box('west-side-wall', [1.7, 0.2, 0.4], [2, 8.2, 3.1]),
  box('east-side-wall', [13.4, 0.2, 0.4], [13.7, 8.2, 3.1]),
  box('west-wallwalk-door', [13.3, 4.196, 0.924], [13.75, 6.596, 2.724], { subtract: true }),
  box('east-wallwalk-door', [1.65, 4.196, 0.924], [2.1, 6.596, 2.724], { subtract: true }),
  box('west-patrol-floor', [1.8, 7.9, 0.17], [5.85, 8.1, 7.97], { layer: 'floor' }),
  box('east-patrol-floor', [9.55, 7.9, 0.17], [13.6, 8.1, 7.97], { layer: 'floor' }),
];
for (const sign of [-1, 1]) {
  const cx = 7.7 + sign * 4.6,
    cz = 2.074 + 3.3;
  for (let index = 0; index < 12; index++) {
    const a = (index * Math.PI) / 12,
      b = ((index + 1) * Math.PI) / 12;
    const points = [
      ...[
        [2.7, a],
        [2.7, b],
        [2.4, b],
        [2.4, a],
      ],
    ].map(([r, t]) => [cx + sign * r * Math.sin(t), cz - r * Math.cos(t)]);
    const vertices = [0.2, 8.2].flatMap((y) => points.map(([x, z]) => [x, y, z]));
    gateVolumes.push(
      box(
        `tower-${sign}-${index}`,
        [Math.min(...points.map((p) => p[0])), 0.2, Math.min(...points.map((p) => p[1]))],
        [Math.max(...points.map((p) => p[0])), 8.2, Math.max(...points.map((p) => p[1]))],
        {
          shape: {
            kind: 'polyhedron',
            vertices,
            faces: [
              [3, 2, 1, 0],
              [4, 5, 6, 7],
              [0, 1, 5, 4],
              [1, 2, 6, 5],
              [2, 3, 7, 6],
              [3, 0, 4, 7],
            ],
          },
        }
      )
    );
  }
  const deck = Array.from({ length: 13 }, (_, index) => {
    const angle = (index * Math.PI) / 12;
    return [cx + sign * 2.4 * Math.sin(angle), cz - 2.4 * Math.cos(angle)];
  });
  gateVolumes.push(
    box(
      `tower-${sign}-patrol-floor`,
      [Math.min(...deck.map(([x]) => x)), 7.9, Math.min(...deck.map(([, z]) => z))],
      [Math.max(...deck.map(([x]) => x)), 8.1, Math.max(...deck.map(([, z]) => z))],
      {
        layer: 'floor',
        shape: {
          kind: 'prism',
          points: deck,
        },
      }
    )
  );
}

const common = {
  floorMetres: 0,
  foundationMetres: -0.5,
  chimneys: false,
  apertures: HEARTHFOLD_CITY_APERTURES,
  assemblies: [],
  floorOffset: 0.017,
};
const definitions = {
  cityGuardhouse: {
    ...common,
    version: 'hearthfold-city-guardhouse-v1',
    name: 'City Guardhouse',
    doorThresholdMetres: { main: 0.2 },
    length: 8,
    width: 10,
    storeys: 2,
    heightFeet: 50,
    levelElevationsFeet: [0, 40 / 3],
    interiorWallHeightFeet: [40 / 3, 40 / 3],
    interiorWallHeightZones: [
      [{ xFeet: 0, zFeet: 25, widthFeet: 45, depthFeet: 25, heightFeet: 10 }],
      [],
    ],
    wallHeightMetres: 8,
    wallThicknessMetres: 0.55,
    interiors: [
      { cols: 9, rows: 10 },
      { cols: 5, rows: 5 },
    ],
    interiorProjection: {
      x: [
        [0, 0],
        [8, 45],
      ],
      z: [
        [0, 0],
        [4, 25],
        [10, 50],
      ],
    },
    additionalWalls: walls('cityGuardhouse'),
    additionalModules: modules('cityGuardhouse'),
    additionalVolumes: guardVolumes,
    nativeWindows: [
      {
        floor: 0,
        side: 'north',
        x: 0,
        z: -4.17,
        width: 0.41,
        sill: 1.43,
        height: 1.34,
        thickness: 0.55,
        insideAlong: 22.5,
        insideWallFeet: 0,
        maxCreatureSize: 'tiny',
      },
      guardUpperWindow('north', -4.17),
      guardUpperWindow('south', 0.83),
    ],
  },
  cityPublicStable: {
    ...common,
    version: 'hearthfold-city-public-stable-v1',
    name: 'Eight-Stall Public Stable',
    length: 18,
    width: 21,
    storeys: 1,
    heightFeet: 25,
    mode: 'open',
    nativeInterior: true,
    exteriorOnly: true,
    navigationPointsFeet: [3, 6, 9, 12].flatMap((z) =>
      [-1, 1].flatMap((side) =>
        [7.5, 6.75, 6, 5.25, 5.1, 4.5, 3.75].map((x) => ({
          x: (9 - (side < 0 ? x : 18 - x)) / 0.3,
          y: 0,
          z: (10.5 - (z + (side < 0 ? 1.35 : 1.65))) / 0.3,
        }))
      )
    ),
    interiors: [{ cols: 12, rows: 14 }],
    nativeDoors: [nativeDoor('main', 'south', { x: 0, z: 10.5 }, 6, 3, 0, 18)],
    additionalWalls: walls('cityPublicStable'),
    additionalModules: modules('cityPublicStable'),
    additionalVolumes: [
      roofSlope('west-outer-roof', 3, 21, 0, 3, 3, 6, 'z'),
      roofSlope('west-inner-roof', 3, 21, 3, 6, 6, 3, 'z'),
      roofSlope('east-outer-roof', 3, 21, 12, 15, 3, 6, 'z'),
      roofSlope('east-inner-roof', 3, 21, 15, 18, 6, 3, 'z'),
      ...fittingVolumes('cityPublicStable'),
    ],
  },
  cityGatehouse: {
    ...common,
    version: 'hearthfold-city-gatehouse-v1',
    name: 'City Gatehouse',
    entryWallHeightFeet: 8.2 / 0.3,
    openEntrances: ['rear', 'west-wallwalk', 'east-wallwalk'],
    wallWalkEntrances: ['west-wallwalk', 'east-wallwalk'],
    doorThresholdMetres: { main: 0.2, rear: 0.2, 'west-wallwalk': 0.196, 'east-wallwalk': 0.196 },
    portcullis: {
      entryId: 'main',
      modelKey: HEARTHFOLD_DEFENCE_SOURCE_MODELS.HF_Cas_Portcullis_Large_01,
      raisedMetres: 4.5,
      closedMetres: 0,
      facadeOffsetMetres: 0.25,
      bars: HEARTHFOLD_PORTCULLIS_BARS,
      controlModelKey: HEARTHFOLD_DEFENCE_SOURCE_MODELS.HF_Cas_Windlass_Capstan_01,
      controlBoundsMetres: { min: [-0.95, 0, -0.883884], max: [1.51, 1.54, 0.883884] },
    },
    length: 15.4,
    width: 9.2,
    storeys: 3,
    heightFeet: 45,
    levelElevationsFeet: [0, 40 / 3, 80 / 3],
    interiorWallHeightFeet: [20, 40 / 3, 10 / 3],
    interiorWallHeightZones: [
      [
        { xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 30, heightFeet: 40 / 3 },
        { xFeet: 40, zFeet: 0, widthFeet: 25, depthFeet: 30, heightFeet: 40 / 3 },
      ],
      [],
      [],
    ],
    interiorParapetFloors: [2],
    wallHeightMetres: 8.2,
    wallThicknessMetres: 0.3,
    interiors: [
      { cols: 13, rows: 8 },
      { cols: 5, rows: 6 },
      { cols: 5, rows: 6 },
      { cols: 13, rows: 6 },
    ],
    additionalModules: modules('cityGatehouse'),
    additionalVolumes: gateVolumes,
    nativeDoors: [
      nativeDoor('main', 'south', { x: 0, z: 4.496 }, 3.6, 5.8, 0, 15.4),
      nativeDoor('rear', 'north', { x: 0, z: -3.496 }, 3.6, 5.8, 0, 15.4),
      nativeDoor('west-wallwalk', 'west', { x: -6, z: 2.776 }, 1.8, 2.4, 1, 9.2),
      nativeDoor('east-wallwalk', 'east', { x: 6, z: 2.776 }, 1.8, 2.4, 1, 9.2),
    ],
  },
};

export const HEARTHFOLD_CITY_DEFENCES = Object.freeze(
  Object.fromEntries(
    Object.entries(definitions).map(([kind, definition]) => [
      kind,
      composeHearthfoldCityBuilding(kind, definition, HEARTHFOLD_DEFENCE_SOURCE_MODELS),
    ])
  )
);
