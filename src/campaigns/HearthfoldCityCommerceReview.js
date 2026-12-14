import CampaignWorld from './CampaignWorld.js';
import { validateScene } from './CampaignScene.js';
import { reconcileBuildingScene } from './BuildingAssembly.js';
import { addBlankLocationMap, ensureCampaignLocations } from './CampaignLocations.js';
import { prepareDungeonInteriorScene } from './InteriorDungeonAssembly.js';
import { interiorStairLayout } from './InteriorStairGeometry.js';
import {
  blankPilot,
  nativePilotModelCache,
  stagePilotFurniture,
  connectHearthfoldInteriorDoor,
  connectHearthfoldNativeDoor,
  bindHearthfoldOutsideEntrance,
  addHearthfoldInteriorPartition,
  addHearthfoldTimber,
  guardHearthfoldStairs,
  colorHearthfoldStairs,
  addHearthfoldWindows,
} from './HearthfoldCottagePilot.js';
import { createStructure, structureVolumes } from '../terrain/ConstructionBlueprints.js';
import { buildingExteriorDoors, buildingLocalToFeet } from '../terrain/BuildingModel.js';
import { HEARTHFOLD_CITY_COMMERCE } from '../config/assets/HearthfoldCityCommerceAssets.js';
import { HEARTHFOLD_CITY_CRAFTS } from '../config/assets/HearthfoldCityCraftAssets.js';
import { HEARTHFOLD_CITY_HOSPITALITY } from '../config/assets/HearthfoldCityHospitalityAssets.js';
import { HEARTHFOLD_CITY_CIVIC } from '../config/assets/HearthfoldCityCivicAssets.js';
import { HEARTHFOLD_CITY_SERVICES } from '../config/assets/HearthfoldCityServicesAssets.js';
import { HEARTHFOLD_CITY_DEFENCES } from '../config/assets/HearthfoldCityDefenceAssets.js';
import {
  getHearthfoldVillageSupport,
  HEARTHFOLD_COMPACT_STAIR_FLOOR_CUTS,
} from '../config/assets/HearthfoldVillageAssets.js';
import { hearthfoldCityDefenceInteriorPlan } from './HearthfoldCityDefencePlans.js';
import { HEARTHFOLD_GATEHOUSE_ROOF as GATEHOUSE_ROOF } from '../config/assets/HearthfoldGatehouseRoof.js';
import { gatehouseRoofPoint } from '../terrain/HearthfoldGatehouseRoof.js';
import {
  HEARTHFOLD_DEFENCE_FURNISHINGS,
  HEARTHFOLD_DEFENCE_YARD_FURNISHINGS,
  HEARTHFOLD_DEFENCE_PROGRAMMES,
} from './HearthfoldCityDefenceFurnishings.js';
import {
  createHearthfoldCityWall,
  extendHearthfoldCityWall,
  rebuildHearthfoldCityWalls,
} from '../terrain/HearthfoldCityWalls.js';
import {
  HEARTHFOLD_SERVICES_FURNISHINGS,
  HEARTHFOLD_SERVICES_YARD_FURNISHINGS,
  HEARTHFOLD_SERVICES_PROGRAMMES,
} from './HearthfoldCityServicesFurnishings.js';
import {
  HEARTHFOLD_CIVIC_FURNISHINGS,
  HEARTHFOLD_CIVIC_YARD_FURNISHINGS,
  HEARTHFOLD_CIVIC_PROGRAMMES,
} from './HearthfoldCityCivicFurnishings.js';
import {
  HEARTHFOLD_HOSPITALITY_FURNISHINGS,
  HEARTHFOLD_HOSPITALITY_YARD_FURNISHINGS,
  HEARTHFOLD_HOSPITALITY_PROGRAMMES,
} from './HearthfoldCityHospitalityFurnishings.js';
import {
  HEARTHFOLD_CRAFT_FURNISHINGS,
  HEARTHFOLD_CRAFT_YARD_FURNISHINGS,
} from './HearthfoldCityCraftFurnishings.js';
import {
  HEARTHFOLD_COMMERCE_FURNISHINGS,
  HEARTHFOLD_COMMERCE_YARD_FURNISHINGS,
} from './HearthfoldCityCommerceFurnishings.js';
import {
  createHearthfoldVillageSupport,
  hearthfoldVillageInteriorWindows,
  hearthfoldVillageWindowFacades,
} from '../terrain/generation/HearthfoldVillageSupport.js';
import {
  hearthfoldAuthoredPlacement,
  hearthfoldTimberFloorPlacements,
} from '../terrain/generation/HearthfoldPlacements.js';
import {
  HEARTHFOLD_INTERIOR_WINDOWS,
  HEARTHFOLD_COTTAGE_KIT,
} from '../config/assets/HearthfoldAssets.js';
import { applyHearthfoldShelfFinishes } from '../terrain/generation/HearthfoldCottage.js';
import {
  getConstructionPalette,
  getConstructionAppearance,
} from '../config/biome/ConstructionPalettes.js';
import {
  buildConstructionAssets,
  releaseConstructionAssets,
} from '../scene/terrain/ConstructionAssets.js';

const DESIGNS = Object.freeze({
  marketHall: { x: 50, z: 55, floors: ['Trading hall and receiving'] },
  apothecary: {
    x: 145,
    z: 55,
    floors: ['Dispensing and compounding', 'Dry herbs, stock and records'],
    stairX: 25,
  },
  butcherShop: { x: 50, z: 145, floors: ['Sales, preparation and larder'] },
  cityTailor: {
    x: 145,
    z: 145,
    floors: ['Showroom, fitting and stock', 'Cutting, sewing and pattern work'],
    stairX: 5,
  },
});
const CRAFT_DESIGNS = Object.freeze({
  cityJeweler: {
    x: 50,
    z: 55,
    floors: ['Display gallery and strongroom', 'Fine work and records'],
    stairX: 25,
    stairZ: 30,
  },
  cityBakery: { x: 145, z: 55, floors: ['Shop, preparation and ovens'] },
  citySmithy: { x: 50, z: 145, floors: ['Native forge, sales and receiving'] },
  cityCarpenter: {
    x: 145,
    z: 145,
    floors: ['Orders, joinery and stock', 'Patterns, records and fittings'],
    stairX: 35,
    stairZ: 50,
  },
});
const HOSPITALITY_DESIGNS = Object.freeze(
  Object.fromEntries(
    Object.entries({
      cityWarehouse: { x: 55, z: 60, stairs: [[35, 40, 35, 40]] },
      countingHouse: { x: 155, z: 60, stairs: [[25, 30, 25, 30]] },
      cityInn: {
        x: 60,
        z: 155,
        stairs: [
          [45, 50, 25, 50],
          [5, 50, 5, 50],
        ],
        origins: [
          [0, 0],
          [20, 0],
          [20, 0],
        ],
      },
      cityTavern: { x: 155, z: 155, stairs: [[5, 40, 5, 40]] },
    }).map(([kind, design]) => [
      kind,
      { ...design, floors: HEARTHFOLD_HOSPITALITY_PROGRAMMES[kind].map((floor) => floor.name) },
    ])
  )
);
const CIVIC_DESIGNS = Object.freeze(
  Object.fromEntries(
    Object.entries({
      guildhall: {
        x: 55,
        z: 60,
        stairs: [[55, 60, 55, 20]],
        origins: [
          [0, 0],
          [0, 40],
        ],
      },
      townHall: { x: 155, z: 60, stairs: [[5, 25, 5, 25]] },
      courthouse: {
        x: 55,
        z: 155,
        stairs: [[10, 50, 10, 25]],
        origins: [
          [0, 0],
          [0, 25],
        ],
      },
      cityTemple: { x: 155, z: 155, entry: { side: 'east', offsetFeet: 75, wallFeet: 50 } },
    }).map(([kind, design]) => [
      kind,
      { ...design, floors: HEARTHFOLD_CIVIC_PROGRAMMES[kind].map((floor) => floor.name) },
    ])
  )
);
const SERVICES_DESIGNS = Object.freeze(
  Object.fromEntries(
    Object.entries({
      cityLibrary: {
        x: 55,
        z: 60,
        stairs: [[15, 60, 15, 60]],
      },
      citySchool: {
        x: 155,
        z: 60,
        entry: { side: 'south', offsetFeet: 30, wallFeet: 55 },
      },
      cityInfirmary: {
        x: 55,
        z: 155,
        entry: { side: 'south', offsetFeet: 45, wallFeet: 85 },
      },
      cityBarracks: {
        x: 155,
        z: 155,
        stairs: [[55, 60, 55, 20]],
        origins: [
          [0, 0],
          [0, 40],
        ],
      },
    }).map(([kind, design]) => [
      kind,
      { ...design, floors: HEARTHFOLD_SERVICES_PROGRAMMES[kind].map((floor) => floor.name) },
    ])
  )
);
const PROFILES = {
  ...HEARTHFOLD_CITY_COMMERCE,
  ...HEARTHFOLD_CITY_CRAFTS,
  ...HEARTHFOLD_CITY_HOSPITALITY,
  ...HEARTHFOLD_CITY_CIVIC,
  ...HEARTHFOLD_CITY_SERVICES,
  ...HEARTHFOLD_CITY_DEFENCES,
};
const DEFENCE_DESIGNS = Object.freeze(
  Object.fromEntries(
    Object.entries({
      cityGuardhouse: { x: 70, z: 70 },
      cityPublicStable: { x: 200, z: 70 },
      cityGatehouse: { x: 70, z: 200 },
    }).map(([kind, design]) => [
      kind,
      {
        ...design,
        floors: HEARTHFOLD_DEFENCE_PROGRAMMES[kind].map((floor) => floor.name),
      },
    ])
  )
);
const FURNISHINGS = {
  ...HEARTHFOLD_COMMERCE_FURNISHINGS,
  ...HEARTHFOLD_CRAFT_FURNISHINGS,
  ...HEARTHFOLD_HOSPITALITY_FURNISHINGS,
  ...HEARTHFOLD_CIVIC_FURNISHINGS,
  ...HEARTHFOLD_SERVICES_FURNISHINGS,
  ...HEARTHFOLD_DEFENCE_FURNISHINGS,
};
const YARD_FURNISHINGS = {
  ...HEARTHFOLD_COMMERCE_YARD_FURNISHINGS,
  ...HEARTHFOLD_CRAFT_YARD_FURNISHINGS,
  ...HEARTHFOLD_HOSPITALITY_YARD_FURNISHINGS,
  ...HEARTHFOLD_CIVIC_YARD_FURNISHINGS,
  ...HEARTHFOLD_SERVICES_YARD_FURNISHINGS,
  ...HEARTHFOLD_DEFENCE_YARD_FURNISHINGS,
};

export function hearthfoldCityCommerceInteriorPlan(kind) {
  if (DEFENCE_DESIGNS[kind]) return hearthfoldCityDefenceInteriorPlan(kind);
  const profile = PROFILES[kind];
  const design =
    DESIGNS[kind] ??
    CRAFT_DESIGNS[kind] ??
    HOSPITALITY_DESIGNS[kind] ??
    CIVIC_DESIGNS[kind] ??
    SERVICES_DESIGNS[kind];
  if (!profile || !design || profile.nativeInterior)
    throw new Error('Choose an approved enclosed city-trade design');
  const floors = design.floors.map((name, index) => ({
    id: `${kind}-level-${index}`,
    name,
    elevationFeet: index * 10,
  }));
  const areas = floors.map((floor, index) => ({
    id: `${kind}-room-${index}`,
    name: `${profile.name}: ${floor.name}`,
    floorId: floor.id,
    xFeet: design.origins?.[index]?.[0] ?? (kind === 'cityCarpenter' && index === 1 ? 20 : 0),
    zFeet:
      design.origins?.[index]?.[1] ??
      (kind === 'apothecary' && index === 1
        ? 20
        : kind === 'cityCarpenter' && index === 1
          ? 30
          : 0),
    widthFeet: profile.interiors[index].cols * 5,
    depthFeet: profile.interiors[index].rows * 5,
    ...(SERVICES_DESIGNS[kind] && index === 0
      ? {
          shape: {
            parts: {
              cityLibrary: [
                { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 65 },
                { kind: 'rectangle', xFeet: 40, zFeet: 0, widthFeet: 25, depthFeet: 65 },
                { kind: 'rectangle', xFeet: 25, zFeet: 25, widthFeet: 15, depthFeet: 15 },
              ],
              citySchool: [
                { kind: 'rectangle', xFeet: 0, zFeet: 20, widthFeet: 65, depthFeet: 35 },
                { kind: 'rectangle', xFeet: 20, zFeet: 0, widthFeet: 25, depthFeet: 20 },
              ],
              cityInfirmary: [
                { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 35, depthFeet: 65 },
                { kind: 'rectangle', xFeet: 35, zFeet: 40, widthFeet: 25, depthFeet: 45 },
              ],
              cityBarracks: [
                { kind: 'rectangle', xFeet: 0, zFeet: 40, widthFeet: 65, depthFeet: 25 },
                { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 40 },
                { kind: 'rectangle', xFeet: 45, zFeet: 0, widthFeet: 20, depthFeet: 40 },
              ],
            }[kind],
          },
        }
      : CIVIC_DESIGNS[kind] && index === 0
        ? {
            shape: {
              parts: {
                guildhall: [
                  { kind: 'rectangle', xFeet: 0, zFeet: 40, widthFeet: 65, depthFeet: 25 },
                  { kind: 'rectangle', xFeet: 15, zFeet: 0, widthFeet: 35, depthFeet: 40 },
                ],
                townHall: [
                  { kind: 'rectangle', xFeet: 25, zFeet: 0, widthFeet: 35, depthFeet: 65 },
                  { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 35 },
                ],
                courthouse: [
                  { kind: 'rectangle', xFeet: 55, zFeet: 25, widthFeet: 20, depthFeet: 30 },
                  { kind: 'rectangle', xFeet: 20, zFeet: 0, widthFeet: 35, depthFeet: 35 },
                  { kind: 'rectangle', xFeet: 0, zFeet: 25, widthFeet: 20, depthFeet: 30 },
                ],
                cityTemple: [
                  { kind: 'rectangle', xFeet: 15, zFeet: 0, widthFeet: 35, depthFeet: 85 },
                  { kind: 'rectangle', xFeet: 0, zFeet: 30, widthFeet: 65, depthFeet: 30 },
                ],
              }[kind],
            },
          }
        : kind === 'countingHouse' && index === 0
          ? {
              shape: {
                parts: [
                  { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 35, depthFeet: 45 },
                  { kind: 'rectangle', xFeet: 5, zFeet: 45, widthFeet: 25, depthFeet: 10 },
                ],
              },
            }
          : kind === 'cityInn' && index === 0
            ? {
                shape: {
                  parts: [
                    { kind: 'rectangle', xFeet: 0, zFeet: 30, widthFeet: 75, depthFeet: 25 },
                    { kind: 'rectangle', xFeet: 20, zFeet: 0, widthFeet: 35, depthFeet: 30 },
                  ],
                },
              }
            : kind === 'apothecary' && index === 0
              ? {
                  shape: {
                    parts: [
                      { kind: 'rectangle', xFeet: 0, zFeet: 20, widthFeet: 35, depthFeet: 25 },
                      { kind: 'rectangle', xFeet: 10, zFeet: 0, widthFeet: 25, depthFeet: 20 },
                    ],
                  },
                }
              : kind === 'cityBakery'
                ? {
                    shape: {
                      parts: [
                        { kind: 'rectangle', xFeet: 0, zFeet: 20, widthFeet: 45, depthFeet: 25 },
                        { kind: 'rectangle', xFeet: 12.5, zFeet: 0, widthFeet: 20, depthFeet: 20 },
                      ],
                    },
                  }
                : kind === 'cityCarpenter' && index === 0
                  ? {
                      shape: {
                        parts: [
                          { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 45, depthFeet: 30 },
                          { kind: 'rectangle', xFeet: 20, zFeet: 30, widthFeet: 25, depthFeet: 25 },
                        ],
                      },
                    }
                  : {}),
  }));
  return {
    version: 1,
    floors,
    areas,
    connections:
      floors.length === 1
        ? [
            {
              id: `${kind}-entry`,
              kind: 'outside',
              ends: [
                {
                  areaId: areas[0].id,
                  side: 'south',
                  offsetFeet: kind === 'marketHall' ? 15 : kind === 'cityBakery' ? 20 : 10,
                  wallFeet: areas[0].depthFeet,
                  ...design.entry,
                },
              ],
            },
          ]
        : floors.slice(1).map((_, index) => ({
            id: `${kind}-stairs-${index}`,
            kind: 'stairs',
            downDirection:
              CRAFT_DESIGNS[kind] ||
              HOSPITALITY_DESIGNS[kind] ||
              CIVIC_DESIGNS[kind] ||
              SERVICES_DESIGNS[kind]
                ? 'north'
                : 'south',
            stairProfile: 'hearthfold-straight',
            ends: [
              {
                areaId: areas[index].id,
                xFeet: design.stairs?.[index][0] ?? design.stairX,
                zFeet:
                  design.stairs?.[index][1] ?? (kind === 'apothecary' ? 20 : (design.stairZ ?? 0)),
              },
              {
                areaId: areas[index + 1].id,
                xFeet: design.stairs?.[index][2] ?? design.stairX - areas[index + 1].xFeet,
                zFeet:
                  design.stairs?.[index][3] ??
                  (design.stairZ ?? 0) - (CRAFT_DESIGNS[kind] ? areas[index + 1].zFeet : 0),
              },
            ],
          })),
  };
}

function rooms(scene, map, kind, floor) {
  const width = map.building?.lengthFeet ?? map.grid.cols * 5,
    depth = map.building?.widthFeet ?? map.grid.rows * 5;
  const offsetX = map.building?.offsetX ?? 0,
    offsetZ = map.building?.offsetZ ?? 0;
  const sourceCoordinates = !!DEFENCE_DESIGNS[kind];
  if (
    (kind === 'cityBakery' ||
      kind === 'cityInn' ||
      CIVIC_DESIGNS[kind] ||
      SERVICES_DESIGNS[kind] ||
      kind === 'cityGuardhouse' ||
      kind === 'cityGatehouse') &&
    (floor === 0 || (kind === 'cityGatehouse' && floor === 3))
  ) {
    const mask = map.terrain.geometry.volumes.find((volume) =>
      volume.id.endsWith(':outside:block')
    );
    if (!mask) throw new Error('The approved shaped floor must retain its outside mask');
    delete mask.materialRole;
    delete mask.materialColor;
    delete mask.materialStyle;
  }
  const add = (id, name, x1, z1, x2, z2, door = false) => {
    const length = Math.hypot(x2 - x1, z2 - z1);
    if (length < 1e-6) return;
    addHearthfoldInteriorPartition(
      scene,
      map,
      `${kind}-${floor}-${id}`,
      name,
      offsetX + (sourceCoordinates ? (x1 + x2) / 2 : width - (x1 + x2) / 2),
      offsetZ + (sourceCoordinates ? (z1 + z2) / 2 : depth - (z1 + z2) / 2),
      length,
      x1 === x2 ? Math.PI / 2 : 0,
      door,
      getConstructionAppearance('town', kind === 'cityGatehouse' ? (floor === 3 ? 4 : 5) : 0)
    );
  };
  const wall = (id, x1, z1, x2, z2, gap = null, name = '') => {
    if (!gap) return add(id, name, x1, z1, x2, z2);
    const length = Math.hypot(x2 - x1, z2 - z1);
    const point = (offset) => [
      x1 + ((x2 - x1) * offset) / length,
      z1 + ((z2 - z1) * offset) / length,
    ];
    const frameStart = name ? gap[0] - 1 : gap[0];
    const frameEnd = name ? gap[1] + 1 : gap[1];
    if (frameStart < 0 || frameEnd > length)
      throw new Error('The interior doorway needs its existing one-foot jambs');
    const a = point(frameStart),
      b = point(frameEnd);
    add(`${id}-first`, '', x1, z1, ...a);
    add(`${id}-last`, '', ...b, x2, z2);
    if (name) {
      if (gap[1] - gap[0] !== 5)
        throw new Error('An ordinary interior doorway requires its five-foot opening');
      add(id, name, ...a, ...b, true);
    }
  };
  if (kind === 'marketHall') {
    wall('receiving', 0, 57, 35, 57, [12.5, 22.5]);
  } else if (kind === 'apothecary' && floor === 0) {
    wall('compounding', 0, 26.5, 25, 26.5, [10, 15], 'Compounding room');
  } else if (kind === 'butcherShop') {
    wall('preparation', 0, 12.5, 40, 12.5, [25, 30], 'Preparation and yard access');
    wall('larder', 30, 12.5, 30, 25, [3, 8], 'Covered larder');
  } else if (kind === 'cityTailor' && floor === 0) {
    wall('stock', 0, 18, 34.5, 18, [27.5, 32.5], 'Cloth stock and workroom stair');
    wall('fitting-a', 18, 18, 18, 27, [2, 7], 'Fitting room 1');
    wall('fitting-b', 18, 27, 18, 35, [1, 6], 'Fitting room 2');
    wall('fitting-divider', 0, 27, 18, 27);
  } else if (kind === 'cityJeweler' && floor === 0) {
    wall('strongroom-front', 0, 25, 12.5, 25);
    wall('strongroom-door', 12.5, 25, 12.5, 35, [2.5, 7.5], 'Strongroom');
  } else if (kind === 'cityBakery') {
    wall('staff-preparation', 0, 12.5, 45, 12.5, [20, 25], 'Bakehouse preparation');
  } else if (kind === 'cityCarpenter' && floor === 0) {
    wall('joinery', 0, 25, 25, 25, [15, 20], 'Joinery hall');
  } else if (kind === 'citySmithy') {
    wall('forge-sales', 20, 0, 20, 40 / 3, [6, 11], 'Forge and sales');
  } else if (kind === 'countingHouse' && floor === 0) {
    wall('ledger-office', 12.5, 10, 12.5, 40, [2.5, 7.5], 'Ledger office');
    wall('cash-front', 25, 40, 35, 40);
    wall('cash-door', 25, 40, 25, 55, [5, 10], 'Secure cash room');
  } else if (kind === 'cityInn' && floor === 0) {
    wall('kitchen', 55, 0, 55, 25, [15, 20], 'Kitchen and pantry');
  } else if (kind === 'cityInn' && floor > 0) {
    const starts = floor === 1 ? [25, 40] : [15, 25, 40];
    for (const [side, x] of [
      ['west', 14.5],
      ['east', 20.5],
    ]) {
      for (const start of starts) {
        const single = start === 15;
        const number =
          floor === 1 ? (start === 25 ? 1 : 3) : start === 15 ? 5 : start === 25 ? 7 : 9;
        const roomNumber = number + (side === 'east' ? 1 : 0);
        wall(
          `${side}-room-${roomNumber}`,
          x,
          start,
          x,
          start + (single ? 10 : 15),
          single ? [2.5, 7.5] : [5, 10],
          `Guest room ${roomNumber}`
        );
      }
    }
    for (const start of starts) {
      wall(`west-divider-${start}`, 0, start, 14.5, start);
      wall(`east-divider-${start}`, 20.5, start, 35, start);
    }
  } else if (kind === 'guildhall' && floor === 0) {
    wall('assembly', 15, 25, 50, 25, [2.5, 7.5], 'Assembly hall');
  } else if (kind === 'guildhall' && floor === 1) {
    wall('charters', 20, 0, 20, 25, [2.5, 7.5], 'Charters and clerk');
    wall('officers', 45, 0, 45, 25, [2.5, 7.5], 'Guild officers');
  } else if (kind === 'townHall' && floor === 0) {
    wall('administration', 35, 30, 35, 65, [10, 15], 'Civic administration');
  } else if (kind === 'courthouse' && floor === 0) {
    wall('waiting-hearing', 20, 20, 20, 30, [2.5, 7.5], 'Waiting and hearing room');
    wall('court-records', 55, 20, 55, 30, [2.5, 7.5], 'Court staff and records');
  } else if (kind === 'cityTemple') {
    wall('sacristy', 50, 25, 50, 55, [12.5, 17.5], 'Sacristy');
  } else if (kind === 'cityLibrary' && floor === 1) {
    wall('archive', 0, 25, 25, 25, [10, 15], 'Archive and copying');
  } else if (kind === 'citySchool') {
    // Keep five clear feet between the one-foot classroom partitions.
    wall('classroom-a', 29.5, 0, 29.5, 35, [15, 20], 'Classroom 1');
    wall('classroom-b', 35.5, 0, 35.5, 35, [15, 20], 'Classroom 2');
    wall('staff', 20, 35, 45, 35, [10, 15], 'School staff and supplies');
  } else if (kind === 'cityInfirmary') {
    wall('dispensary', 0, 20, 25, 20, [10, 15], 'Dispensary');
    wall('ward-treatment', 25, 20, 25, 45, [15, 20], 'Ward and treatment');
  } else if (kind === 'cityGuardhouse' && floor === 0) {
    wall('watch-office', 10, 25, 35, 25, [10, 15], 'Duty office and watch stair');
  } else if (kind === 'cityGatehouse' && floor === 0) {
    wall('west-duty', 25, 0, 25, 30, [20, 25], 'West duty room');
    wall('east-duty', 40, 0, 40, 30, [20, 25], 'East inspection room');
  } else if (kind === 'cityGatehouse' && floor === 3) {
    wall('operating-west', 25, 10, 25, 25);
    wall('operating-east', 40, 10, 40, 25);
    wall('operating-rear', 25, 25, 40, 25);
    wall('operating-front', 25, 10, 40, 10, [5, 10], 'Gate operating house');
  }
  if (kind === 'butcherShop') {
    for (const [id, x, y, z, w, h, d] of [
      ['left', 1.26, 1.14, 3.2, 0.07, 2.28, 0.07],
      ['right', 3.54, 1.14, 3.2, 0.07, 2.28, 0.07],
      ['rail', 2.4, 2.28, 3.2, 2.35, 0.08, 0.08],
    ]) {
      const toFeet = (value) => (value * 10) / 3;
      addHearthfoldTimber(
        map,
        `${kind}-display-${id}`,
        { x: width - toFeet(x + w / 2), y: toFeet(y - h / 2), z: depth - toFeet(z + d / 2) },
        { x: width - toFeet(x - w / 2), y: toFeet(y + h / 2), z: depth - toFeet(z - d / 2) }
      );
    }
  }
}

function entrances(scene, ownerId, maps, spec, kind, entryIds = null) {
  const definitions = {
    marketHall: { main: ['south', 15, 65], rear: ['north', 15, 0] },
    apothecary: { main: ['south', 15, 45], rear: ['north', 25, 0] },
    butcherShop: { main: ['south', 10, 25], rear: ['north', 10, 0] },
    cityTailor: { main: ['south', 25, 35], rear: ['north', 5, 0] },
    cityJeweler: { main: ['south', 10, 35], rear: ['north', 15, 0] },
    cityBakery: { main: ['south', 20, 45], rear: ['north', 20, 0] },
    cityCarpenter: { main: ['south', 25, 55], rear: ['north', 25, 0], loading: ['south', 10, 30] },
    cityWarehouse: {
      main: ['south', 35, 70],
      loading: ['south', 5, 70],
      'upper-loading': ['south', 5, 70],
      'office-rear': ['north', 35, 0],
      receiving: ['north', 5, 0],
    },
    countingHouse: { main: ['south', 15, 55], rear: ['north', 15, 0] },
    cityInn: { main: ['south', 35, 55], rear: ['north', 35, 0], kitchen: ['north', 5, 30] },
    cityTavern: { main: ['south', 15, 45], rear: ['north', 25, 0], annex: ['north', 35, 0] },
    guildhall: { main: ['south', 40, 65], 'assembly-rear': ['north', 45, 0] },
    townHall: { main: ['south', 40, 65], 'hall-rear': ['north', 55, 0], office: ['south', 5, 35] },
    courthouse: { main: ['south', 35, 35], waiting: ['south', 55, 55], records: ['south', 5, 55] },
    cityTemple: { main: ['east', 75, 50] },
    cityLibrary: { main: ['south', 55, 65], 'reading-rear': ['north', 55, 0] },
    citySchool: { main: ['south', 30, 55], 'staff-rear': ['north', 30, 0] },
    cityInfirmary: { main: ['south', 45, 85], ward: ['south', 15, 65] },
    cityBarracks: {
      main: ['north', 35, 40],
      'armoury-court': ['west', 20, 45],
      'kitchen-court': ['east', 20, 20],
    },
    cityGuardhouse: { main: ['south', 20, 50] },
    cityGatehouse: {
      main: ['south', 30, 40],
      rear: ['north', 30, 0],
      'west-wallwalk': ['west', 15, 0, 1],
      'east-wallwalk': ['east', 15, 25, 2],
    },
  };
  const profile = PROFILES[kind];
  for (const entry of buildingExteriorDoors(spec)) {
    if (entryIds && !entryIds.includes(entry.id)) continue;
    let pose = definitions[kind][entry.id];
    if (!pose && kind === 'marketHall') {
      const point = profile.sourceDoorPositions[entry.id];
      const along = Math.max(0, Math.min(60, Math.floor((((point.z + 7) / 14) * 65) / 5) * 5));
      pose = [entry.side, along, entry.side === 'east' ? 35 : 0];
    }
    if (!pose)
      throw new Error('Every approved exterior opening needs a connected interior endpoint');
    connectHearthfoldInteriorDoor(
      scene,
      ownerId,
      maps[pose[3] ?? entry.floor].id,
      spec,
      pose[1],
      pose[2],
      {
        side: pose[0],
        kind: profile.openEntrances?.includes(entry.id) ? 'outside' : 'door',
        ...(entry.id === 'main' ? {} : { entryId: entry.id }),
      }
    );
    if (kind === 'marketHall' || (kind === 'cityGatehouse' && entry.id === 'main'))
      scene.logicalPassages.at(-1).open = true;
  }
}

function butcherYard(owner, spec) {
  for (const [id, x, z, length, angle] of [
    ['east', 40 / 3, -40 / 3, 40 / 3, Math.PI / 2],
    ['west', -40 / 3, -40 / 3, 40 / 3, Math.PI / 2],
    ['back-east', (40 / 3 + 2.5) / 2, -20, 40 / 3 - 2.5, 0],
    ['back-west', -(40 / 3 + 2.5) / 2, -20, 40 / 3 - 2.5, 0],
  ]) {
    const point = buildingLocalToFeet(spec, { x, y: 0, z });
    const horizontal = angle === 0;
    addHearthfoldTimber(
      owner,
      `${spec.id}-yard-${id}`,
      {
        x: point.x - (horizontal ? length : 1 / 3) / 2,
        y: 0,
        z: point.z - (horizontal ? 1 / 3 : length) / 2,
      },
      {
        x: point.x + (horizontal ? length : 1 / 3) / 2,
        y: 11 / 3,
        z: point.z + (horizontal ? 1 / 3 : length) / 2,
      }
    );
  }
}

function prepareCityTradeLayout(input, context, options, designs, title) {
  const initial = blankPilot(input, context, options, {
    cols: 17,
    rows: 17,
    subject: `${title.toLowerCase()} review`,
  });
  let scene = initial.scene;
  const ownerId = initial.id;
  ensureCampaignLocations(scene);
  const owner = initial.owner;
  const exteriorCells = designs === DEFENCE_DESIGNS ? 90 : 40;
  owner.grid.cols = Math.max(exteriorCells, owner.grid.cols);
  owner.grid.rows = Math.max(exteriorCells, owner.grid.rows);
  owner.terrain.heights = Array.from({ length: owner.grid.rows }, () =>
    Array(owner.grid.cols).fill(0)
  );
  owner.name = title;
  owner.terrain.biome = 'town';
  owner.terrain.treeDensity = 0;
  owner.terrain.structureGenerationEnabled = false;
  owner.terrain.geometry = { version: 3, structures: [], volumes: [] };
  owner.terrain.placeables = [];
  const view = JSON.parse(JSON.stringify(scene.view));
  for (const [kind, design] of Object.entries(designs)) {
    const exterior = scene.maps.find(({ id }) => id === ownerId);
    const profile = PROFILES[kind];
    if (profile.exteriorOnly) {
      const spec = createStructure(
        createHearthfoldVillageSupport(kind, {
          id: `playable-commerce-${kind}`,
          xFeet: design.x,
          zFeet: design.z,
        })
      );
      exterior.terrain.geometry.structures.push(spec);
      exterior.terrain.geometry.volumes.push(...structureVolumes(spec));
      continue;
    }
    if (profile.nativeInterior) {
      const spec = createStructure(
        createHearthfoldVillageSupport(kind, {
          id: `playable-commerce-${kind}`,
          xFeet: design.x,
          zFeet: design.z,
        })
      );
      exterior.terrain.geometry.structures.push(spec);
      exterior.terrain.geometry.volumes.push(...structureVolumes(spec));
      scene = reconcileBuildingScene(scene, context, { ownerMapId: ownerId });
      const inside = scene.maps.find(
        (map) => map.building?.structureId === spec.id && map.building.floor === 0
      );
      if (!inside) throw new Error('The native smithy must retain its source-sized playing floor');
      inside.name = `${profile.name}: ${design.floors[0]}`;
      inside.terrain.geometry.version = Math.max(3, inside.terrain.geometry.version);
      inside.terrain.geometry.structures ??= [];
      rooms(scene, inside, kind, 0);
      const outside = scene.maps.find((map) => map.id === ownerId);
      for (const entry of buildingExteriorDoors(spec).filter((entry) => entry.id !== 'main'))
        connectHearthfoldNativeDoor(scene, outside, inside, spec, entry, {
          sameMap: entry.id === 'receiving',
          kind: entry.id.startsWith('forge-') ? 'opening' : 'door',
          name:
            entry.id === 'receiving'
              ? 'Receiving court'
              : entry.id === 'sales'
                ? 'Smithy sales entrance'
                : 'Forge side opening',
        });
      continue;
    }
    const groundId = addBlankLocationMap(scene, exterior, profile.name, {
      grid: { ...exterior.grid, ...profile.interiors[0] },
    });
    scene.view.mapId = groundId;
    const plan = hearthfoldCityCommerceInteriorPlan(kind);
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: groundId,
      seed: exterior.terrain.seed,
      biomeKey: 'town',
    });
    scene = prepared.scene;
    const layout = scene.interiorLayouts.at(-1);
    layout.scenery = { densityMultiplier: 0, assetPack: 'hearthfold' };
    const maps = plan.areas.map((area) =>
      scene.maps.find(
        (map) => map.id === layout.areas.find((entry) => entry.areaId === area.id).mapId
      )
    );
    for (const [floor, map] of maps.entries()) {
      map.terrain.constructionVariant = kind === 'cityGatehouse' ? 5 : 0;
      map.terrain.geometry.version = Math.max(3, map.terrain.geometry.version);
      map.terrain.geometry.structures ??= [];
      scene.connections ??= [];
      rooms(scene, map, kind, floor);
    }
    for (const [index, connection] of plan.connections
      .filter(({ kind }) => kind === 'stairs')
      .entries()) {
      colorHearthfoldStairs(
        maps[index],
        plan.areas[index].id,
        connection.id,
        getConstructionPalette('town').timber
      );
      guardHearthfoldStairs(
        maps[index],
        maps[index + 1],
        interiorStairLayout(plan, connection),
        (map, id, min, max, shape = null) => addHearthfoldTimber(map, id, min, max, { shape }),
        connection.id
      );
    }
    const spec = createStructure(
      createHearthfoldVillageSupport(kind, {
        id: `playable-commerce-${kind}`,
        xFeet: design.x,
        zFeet: design.z,
      })
    );
    const outside = scene.maps.find(({ id }) => id === ownerId);
    outside.terrain.geometry.structures.push(spec);
    outside.terrain.geometry.volumes.push(...structureVolumes(spec));
    if (kind === 'butcherShop') butcherYard(outside, spec);
    entrances(scene, ownerId, maps, spec, kind);
    if (prepared.outsideMaps.length) {
      const passage = scene.logicalPassages.find(
        (entry) =>
          entry.version === 5 && entry.building.structureId === spec.id && !entry.building.entryId
      );
      if (!passage)
        throw new Error('The prepared single-floor commerce site needs its native main entrance');
      bindHearthfoldOutsideEntrance(scene, layout, prepared.outsideMaps[0], ownerId, passage);
    }
    scene = reconcileBuildingScene(scene, context, { ownerMapId: ownerId });
    for (const [areaIndex, map] of maps.entries()) {
      const inside = scene.maps.find(({ id }) => id === map.id);
      const floor = plan.floors.findIndex((floor) => floor.id === plan.areas[areaIndex].floorId);
      const windowOptions = DEFENCE_DESIGNS[kind] ? { areaIndex } : {};
      inside.terrain.placeables = hearthfoldVillageInteriorWindows(
        inside,
        spec,
        floor,
        windowOptions
      );
      if (!hearthfoldVillageWindowFacades(spec, floor, windowOptions).length) continue;
      addHearthfoldWindows(
        scene,
        scene.maps.find(({ id }) => id === ownerId),
        inside,
        floor,
        spec,
        windowOptions
      );
    }
  }
  scene.view = view;
  scene.view.mapId = ownerId;
  scene.view.focusTokenId = null;
  Object.assign(scene.view.camera, {
    target: {
      x: (95 * owner.grid.tileWorldSize) / 5,
      y: 0,
      z: (100 * owner.grid.tileWorldSize) / 5,
    },
    yaw: Math.PI / 4,
    pitch: 0.8,
    zoom: 0.8,
    topDown: false,
    manualLock: true,
  });
  return validateScene(scene, context);
}

export function prepareHearthfoldCityCommerceLayout(input, context, options = {}) {
  return prepareCityTradeLayout(input, context, options, DESIGNS, 'City Commerce');
}

export function prepareHearthfoldCityCraftsLayout(input, context, options = {}) {
  return prepareCityTradeLayout(input, context, options, CRAFT_DESIGNS, 'City Crafts');
}

export function prepareHearthfoldCityHospitalityLayout(input, context, options = {}) {
  return prepareCityTradeLayout(
    input,
    context,
    options,
    HOSPITALITY_DESIGNS,
    'City Storage and Hospitality'
  );
}

export function prepareHearthfoldCityCivicLayout(input, context, options = {}) {
  return prepareCityTradeLayout(input, context, options, CIVIC_DESIGNS, 'City Civic Buildings');
}

export function prepareHearthfoldCityServicesLayout(input, context, options = {}) {
  return prepareCityTradeLayout(input, context, options, SERVICES_DESIGNS, 'City Services');
}

export function prepareHearthfoldCityDefencesLayout(input, context, options = {}) {
  const scene = prepareCityTradeLayout(
    input,
    context,
    options,
    DEFENCE_DESIGNS,
    'City Watch, Stable and Defences'
  );
  const owner = scene.maps.find((map) => map.id === scene.view.mapId);
  const walls = [
    createHearthfoldCityWall({
      id: 'city-wall-patrol-0',
      xFeet: 200,
      zFeet: 200,
      bays: 4,
      wallStairs: true,
    }),
  ];
  for (const [index, degrees] of [0, 45, 17, -30].entries())
    walls.push(
      extendHearthfoldCityWall(walls.at(-1), {
        id: `city-wall-patrol-${index + 1}`,
        bays: 3,
        turnRadians: (degrees * Math.PI) / 180,
      })
    );
  const loop = [
    createHearthfoldCityWall({ id: 'city-wall-loop-0', xFeet: 320, zFeet: 100, bays: 3 }),
  ];
  for (let index = 1; index < 4; index++)
    loop.push(
      extendHearthfoldCityWall(loop.at(-1), {
        id: `city-wall-loop-${index}`,
        bays: 3,
        turnRadians: -Math.PI / 2,
      })
    );
  owner.terrain.geometry = rebuildHearthfoldCityWalls({
    ...owner.terrain.geometry,
    structures: [...owner.terrain.geometry.structures, ...[...walls, ...loop].map(createStructure)],
  });
  scene.view.camera.target = {
    x: (195 * owner.grid.tileWorldSize) / 5,
    y: 0,
    z: (160 * owner.grid.tileWorldSize) / 5,
  };
  return validateScene(scene, context);
}

function gatehouseOperatingHouseFloor(placement) {
  const x = (placement.gridX + 0.5 + (placement.gridOffsetX ?? 0)) * 5 + 2.5;
  const z = (placement.gridY + 0.5 + (placement.gridOffsetY ?? 0)) * 5 - 2.5;
  return x > 25 && x < 40 && z > 10 && z < 25;
}

const GATEHOUSE_FLOOR_SKINS = new Set([
  HEARTHFOLD_COTTAGE_KIT.floor,
  ...HEARTHFOLD_COMPACT_STAIR_FLOOR_CUTS.map((part) => part.id),
]);

function savedGatehouseMaps(scene, { ownerMapId, structureId }) {
  const owner = scene.maps.find((map) => map.id === ownerMapId);
  const spec = owner?.terrain.geometry?.structures?.find((spec) => spec.id === structureId);
  if (getHearthfoldVillageSupport(spec)?.cityKind !== 'cityGatehouse')
    throw new Error('Choose the existing source-native city gatehouse to update');
  const main = scene.logicalPassages.find(
    (passage) =>
      passage.version === 5 &&
      passage.building.ownerMapId === ownerMapId &&
      passage.building.structureId === structureId &&
      (passage.building.entryId ?? 'main') === 'main'
  );
  const layout =
    main &&
    scene.interiorLayouts.find((layout) =>
      layout.areas.some((area) => area.mapId === main.ends[1].mapId)
    );
  if (!layout)
    throw new Error('The saved gatehouse must retain its original connected playing areas');
  const maps = [0, 1, 2, 3].map((index) => {
    const area = layout.areas.find((area) => area.areaId === `cityGatehouse-room-${index}`);
    return area && scene.maps.find((map) => map.id === area.mapId);
  });
  if (maps.some((map) => !map))
    throw new Error('The four accepted gatehouse areas must be preserved');
  return { owner, spec, main, maps };
}

function stoneGatehouseFloor(map, index) {
  const appearance = getConstructionAppearance('town', 5);
  map.terrain.constructionVariant = 5;
  map.terrain.placeables = map.terrain.placeables.filter(
    (placement) => !GATEHOUSE_FLOOR_SKINS.has(placement.modelKey)
  );
  for (const wall of map.terrain.geometry.structures ?? []) {
    if (wall.id.startsWith(`cityGatehouse-${index}-`)) wall.appearance = { ...appearance };
  }
  for (const volume of map.terrain.geometry.volumes) {
    if (volume.id.startsWith(`cityGatehouse-${index}-`) && volume.operation === 'add') {
      volume.materialColor = appearance.wallColor;
      volume.materialStyle = appearance.wallMaterial;
    }
  }
}

export function updateHearthfoldCityGatehouseEntryMaterials(input, context, binding) {
  const scene = JSON.parse(JSON.stringify(validateScene(input, context)));
  const { maps } = savedGatehouseMaps(scene, binding);
  stoneGatehouseFloor(maps[0], 0);
  return validateScene(scene, context);
}

export function updateHearthfoldCityGatehouseTowerMaterials(input, context, binding) {
  const scene = JSON.parse(JSON.stringify(validateScene(input, context)));
  const { maps } = savedGatehouseMaps(scene, binding);
  for (const index of [1, 2]) stoneGatehouseFloor(maps[index], index);
  return validateScene(scene, context);
}

function restoreGatehouseRoofSupport(owner, spec) {
  const ids = new Set([-1, 1].map((side) => `${spec.id}-native-tower-${side}-patrol-floor`));
  const caps = structureVolumes(spec).filter(({ id }) => ids.has(id));
  if (caps.length !== 2)
    throw new Error('The native gatehouse must provide both measured curved roof decks');
  const volumes = owner.terrain.geometry.volumes;
  const missing = caps.filter((cap) => !volumes.some(({ id }) => id === cap.id));
  if (!missing.length) return;
  const index = volumes.findIndex(({ structureId }) => structureId === spec.id);
  if (index < 0) throw new Error('The saved gatehouse must retain its authored physical volumes');
  // Later hatch and user cuts must still subtract the restored slabs.
  volumes.splice(index, 0, ...missing);
}

export function updateHearthfoldCityGatehouseRoofSupport(input, context, binding) {
  const scene = JSON.parse(JSON.stringify(validateScene(input, context)));
  const { owner, spec } = savedGatehouseMaps(scene, binding);
  restoreGatehouseRoofSupport(owner, spec);
  return validateScene(scene, context);
}

function addGatehouseRoofVolumes(owner, spec) {
  restoreGatehouseRoofSupport(owner, spec);
  const ids = new Set(owner.terrain.geometry.volumes.map((volume) => volume.id));
  owner.terrain.geometry.volumes.push(
    ...structureVolumes(spec).filter(
      (volume) =>
        !ids.has(volume.id) &&
        (volume.id.startsWith(`${spec.id}-native-roof-`) ||
          volume.id.startsWith(`${spec.id}-roof-step-`))
    )
  );
}

export function upgradeHearthfoldCityGatehouseOutdoorRoof(input, context, binding) {
  const scene = JSON.parse(JSON.stringify(validateScene(input, context)));
  const { owner, spec, maps } = savedGatehouseMaps(scene, binding);
  if (spec.building.nativeRoofAccess === GATEHOUSE_ROOF.version) {
    addGatehouseRoofVolumes(owner, spec);
    for (const door of GATEHOUSE_ROOF.doors) {
      const connection = scene.connections.find(
        (connection) => connection.id === `${spec.id}:control-room:${door.id}`
      );
      if (!connection)
        throw new Error('The saved gatehouse must retain each physical control-room door');
      connection.walkThrough = true;
    }
    return validateScene(scene, context);
  }
  if (scene.creatures.some((actor) => actor.mapId === maps[3].id))
    throw new Error(
      'Move creatures off the legacy enlarged gatehouse roof before upgrading its outdoor access'
    );
  const upgraded = createStructure({
    ...spec,
    building: { ...spec.building, nativeRoofAccess: GATEHOUSE_ROOF.version },
  });
  owner.terrain.geometry.structures = owner.terrain.geometry.structures.map((entry) =>
    entry.id === spec.id ? upgraded : entry
  );
  addGatehouseRoofVolumes(owner, upgraded);
  for (const definition of GATEHOUSE_ROOF.hatches) {
    const center = gatehouseRoofPoint(upgraded, definition.landing);
    scene.logicalPassages.push({
      version: 3,
      id: `${spec.id}:roof-hatch:${definition.id}`,
      kind: 'trap-door',
      open: false,
      locked: false,
      ends: [
        { mapId: maps[definition.roomIndex].id, xFeet: 0, zFeet: 20 },
        { mapId: owner.id, xFeet: center.x - 2.5, zFeet: center.z - 2.5, heightFeet: center.y },
      ],
    });
  }
  for (const { id, center, normal } of GATEHOUSE_ROOF.doors) {
    scene.connections.push({
      id: `${spec.id}:control-room:${id}`,
      name: `Gate control room ${id} door`,
      kind: 'door',
      walkThrough: true,
      enabled: true,
      open: false,
      locked: false,
      feature: { mapId: owner.id, volumeIds: [`${spec.id}-native-roof-door-${id}-opening`] },
      ends: [-1, 1].map((side) => ({
        mapId: owner.id,
        positionFeet: gatehouseRoofPoint(upgraded, {
          x: center.x + side * normal.x * 0.22,
          y: center.y,
          z: center.z + side * normal.z * 0.22,
        }),
      })),
      pathFeet: [],
    });
  }
  const capstanKey = 'hearthfold-defences-windlass-capstan-01';
  const savedCapstans = maps[3].terrain.placeables.filter(
    (placement) => placement.modelKey === capstanKey
  );
  if (savedCapstans.length !== 1)
    throw new Error('The saved gatehouse must retain its single approved capstan');
  const placement = hearthfoldAuthoredPlacement(
    owner,
    capstanKey,
    gatehouseRoofPoint(upgraded, GATEHOUSE_ROOF.capstan),
    Math.PI - spec.angleRadians,
    'structure'
  );
  owner.terrain.placeables.push({ ...savedCapstans[0], ...placement });
  const capstanBounds = getHearthfoldVillageSupport(upgraded).portcullis.controlBoundsMetres;
  const corners = [0, 1].flatMap((x) =>
    [0, 1].flatMap((y) =>
      [0, 1].map((z) =>
        gatehouseRoofPoint(
          upgraded,
          Object.fromEntries(
            ['x', 'y', 'z'].map((axis, index) => [
              axis,
              GATEHOUSE_ROOF.capstan[axis] + capstanBounds[[x, y, z][index] ? 'max' : 'min'][index],
            ])
          )
        )
      )
    )
  );
  const unit = owner.grid.tileWorldSize / 5;
  owner.terrain.coverBounds = [
    ...(owner.terrain.coverBounds || []),
    {
      min: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [
          axis,
          Math.min(...corners.map((point) => point[axis])) * unit,
        ])
      ),
      max: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [
          axis,
          Math.max(...corners.map((point) => point[axis])) * unit,
        ])
      ),
    },
  ];
  for (const index of [1, 2]) stoneGatehouseFloor(maps[index], index);
  if (maps[3].name === HEARTHFOLD_DEFENCE_PROGRAMMES.cityGatehouse[3].name)
    maps[3].name = 'Legacy enlarged gatehouse roof (reference)';
  return validateScene(scene, context);
}

export function upgradeHearthfoldCityGatehouse(input, context, { ownerMapId, structureId }) {
  const scene = JSON.parse(JSON.stringify(validateScene(input, context)));
  const { owner, spec, main, maps } = savedGatehouseMaps(scene, { ownerMapId, structureId });
  restoreGatehouseRoofSupport(owner, spec);
  for (const index of [0, 1, 2]) stoneGatehouseFloor(maps[index], index);
  if (main.kind === 'outside') {
    main.kind = 'door';
    main.open = true;
    main.locked = false;
  }
  const raised = ['west-wallwalk', 'east-wallwalk'].filter(
    (entryId) =>
      !scene.logicalPassages.some(
        (passage) =>
          passage.version === 5 &&
          passage.building.ownerMapId === ownerMapId &&
          passage.building.structureId === structureId &&
          passage.building.entryId === entryId
      )
  );
  entrances(scene, ownerMapId, maps, spec, 'cityGatehouse', raised);
  const cuts = structureVolumes(spec).filter(
    (volume) =>
      volume.operation === 'subtract' &&
      ['west-wallwalk-door', 'east-wallwalk-door'].some((name) => volume.id.endsWith(name))
  );
  if (cuts.length !== 2)
    throw new Error('The native wall-walk openings must have their measured physical cuts');
  for (const cut of cuts)
    if (!owner.terrain.geometry.volumes.some((volume) => volume.id === cut.id))
      owner.terrain.geometry.volumes.push(cut);
  const top = maps[3],
    appearance = getConstructionAppearance('town', 4);
  if (top.name === 'Gate operation and parapet patrol representation')
    top.name = HEARTHFOLD_DEFENCE_PROGRAMMES.cityGatehouse[3].name;
  if ((top.terrain.constructionVariant ?? 0) === 0) top.terrain.constructionVariant = 5;
  top.terrain.placeables = top.terrain.placeables.filter(
    (placement) =>
      !GATEHOUSE_FLOOR_SKINS.has(placement.modelKey) || gatehouseOperatingHouseFloor(placement)
  );
  for (const wall of top.terrain.geometry.structures) {
    if (wall.id.startsWith('cityGatehouse-3-operating-')) wall.appearance = { ...appearance };
  }
  for (const volume of top.terrain.geometry.volumes) {
    if (volume.id.startsWith('cityGatehouse-3-operating-') && volume.operation === 'add') {
      volume.materialColor = appearance.wallColor;
      volume.materialStyle = appearance.wallMaterial;
    }
  }
  return validateScene(scene, context);
}

export function hearthfoldCityCommercePlacements(kind, floor, map) {
  const profile = PROFILES[kind];
  const recipe = FURNISHINGS[kind]?.[floor];
  if (!profile || !Number.isInteger(floor) || !recipe || !Array.isArray(map?.terrain?.placeables))
    throw new Error('Commerce furnishings require an approved floor and map');
  const flooring =
    kind === 'cityGatehouse'
      ? floor === 3
        ? hearthfoldTimberFloorPlacements(map).filter(gatehouseOperatingHouseFloor)
        : []
      : !profile.nativeInterior
        ? hearthfoldTimberFloorPlacements(map)
        : [];
  const placements = [
    ...flooring,
    ...map.terrain.placeables.filter(({ modelKey }) =>
      HEARTHFOLD_INTERIOR_WINDOWS.includes(modelKey)
    ),
    ...recipe.map(([model, x, z, angle, y, type]) =>
      hearthfoldAuthoredPlacement(
        map,
        model,
        {
          x: x + (map.building?.offsetX ?? 0),
          y,
          z: z + (map.building?.offsetZ ?? 0),
        },
        angle,
        type
      )
    ),
  ];
  const plan =
    DEFENCE_DESIGNS[kind] && !profile.exteriorOnly ? hearthfoldCityDefenceInteriorPlan(kind) : null;
  const physicalFloor = plan
    ? plan.floors.findIndex((level) => level.id === plan.areas[floor].floorId)
    : floor;
  return applyHearthfoldShelfFinishes(placements, map, profile.version, physicalFloor);
}

async function prepareCityTradeReview(input, context, gameManager, options, designs, layout) {
  const scene = layout(input, context, options);
  const owner = scene.maps.find(({ id }) => id === scene.view.mapId);
  const cache = nativePilotModelCache(gameManager, owner);
  const world = CampaignWorld.fromScene(scene, context);
  const specs = [
    ...owner.terrain.geometry.structures,
    ...scene.interiorLayouts.flatMap((layout) =>
      layout.areas.flatMap(({ mapId }) => world.getExteriorInteriorWalls(mapId).specs)
    ),
  ];
  const construction = await buildConstructionAssets({
    specs,
    three: gameManager.threeSceneManager.three,
    worldUnitsPerFoot: owner.grid.tileWorldSize / 5,
    modelAssetCache: cache,
    strict: true,
  });
  releaseConstructionAssets(construction);
  for (const [kind, design] of Object.entries(designs)) {
    if (PROFILES[kind].exteriorOnly) continue;
    if (PROFILES[kind].nativeInterior) {
      const map = scene.maps.find(
        (map) => map.building?.structureId === `playable-commerce-${kind}`
      );
      await stagePilotFurniture(
        gameManager,
        cache,
        map,
        hearthfoldCityCommercePlacements(kind, 0, map),
        { world }
      );
      continue;
    }
    const layout = scene.interiorLayouts.find((entry) =>
      entry.areas.some((area) => area.areaId === `${kind}-room-0`)
    );
    for (let floor = 0; floor < design.floors.length; floor++) {
      const area = layout.areas.find(({ areaId }) => areaId === `${kind}-room-${floor}`);
      const map = scene.maps.find(({ id }) => id === area.mapId);
      await stagePilotFurniture(
        gameManager,
        cache,
        map,
        hearthfoldCityCommercePlacements(kind, floor, map),
        { world }
      );
    }
  }
  await stagePilotFurniture(
    gameManager,
    cache,
    owner,
    hearthfoldCityCommerceExteriorPlacements(owner, designs),
    { world }
  );
  return validateScene(scene, context);
}

export function prepareHearthfoldCityCommerceReview(input, context, gameManager, options = {}) {
  return prepareCityTradeReview(
    input,
    context,
    gameManager,
    options,
    DESIGNS,
    prepareHearthfoldCityCommerceLayout
  );
}

export function prepareHearthfoldCityCraftsReview(input, context, gameManager, options = {}) {
  return prepareCityTradeReview(
    input,
    context,
    gameManager,
    options,
    CRAFT_DESIGNS,
    prepareHearthfoldCityCraftsLayout
  );
}

export function prepareHearthfoldCityHospitalityReview(input, context, gameManager, options = {}) {
  return prepareCityTradeReview(
    input,
    context,
    gameManager,
    options,
    HOSPITALITY_DESIGNS,
    prepareHearthfoldCityHospitalityLayout
  );
}

export function prepareHearthfoldCityCivicReview(input, context, gameManager, options = {}) {
  return prepareCityTradeReview(
    input,
    context,
    gameManager,
    options,
    CIVIC_DESIGNS,
    prepareHearthfoldCityCivicLayout
  );
}

export function prepareHearthfoldCityServicesReview(input, context, gameManager, options = {}) {
  return prepareCityTradeReview(
    input,
    context,
    gameManager,
    options,
    SERVICES_DESIGNS,
    prepareHearthfoldCityServicesLayout
  );
}

export function prepareHearthfoldCityDefencesReview(input, context, gameManager, options = {}) {
  return prepareCityTradeReview(
    input,
    context,
    gameManager,
    options,
    DEFENCE_DESIGNS,
    prepareHearthfoldCityDefencesLayout
  );
}

export function hearthfoldCityCommerceExteriorPlacements(owner, designs = DESIGNS) {
  return Object.keys(designs).flatMap((kind) => {
    const recipe = YARD_FURNISHINGS[kind];
    const spec = owner.terrain.geometry.structures.find(
      ({ id }) => id === `playable-commerce-${kind}`
    );
    if (!spec) throw new Error('Commerce exterior furnishings require all four approved sites');
    const native = PROFILES[kind].nativeInterior ? FURNISHINGS[kind][0] : null;
    const indoorModels = new Set(native?.map(([model]) => model));
    const placements = native
      ? [
          ...recipe.filter(([model]) => !indoorModels.has(model)),
          ...native.map(([model, x, z, angle, y, type]) => [
            model,
            x - spec.lengthFeet / 2,
            z - spec.widthFeet / 2,
            angle,
            y,
            type,
          ]),
        ]
      : recipe;
    return placements.map(([model, x, z, angle, y, type]) => {
      const point = buildingLocalToFeet(spec, { x, y, z });
      return hearthfoldAuthoredPlacement(owner, model, point, angle + spec.angleRadians, type);
    });
  });
}
