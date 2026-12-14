import { getConstructionAppearance } from '../../config/biome/ConstructionPalettes.js';
import {
  HEARTHFOLD_BAKERY_KIT as BAKERY,
  HEARTHFOLD_BAKERY_VERSION,
  HEARTHFOLD_BARN_KIT as BARN,
  HEARTHFOLD_BARN_VERSION,
  HEARTHFOLD_CARPENTER_KIT as CARPENTER,
  HEARTHFOLD_CARPENTER_VERSION,
  HEARTHFOLD_CHAPEL_KIT as CHAPEL,
  HEARTHFOLD_CHAPEL_VERSION,
  HEARTHFOLD_FARMHOUSE_VERSION,
  HEARTHFOLD_STABLE_VERSION,
  HEARTHFOLD_GRANARY_VERSION,
  HEARTHFOLD_COTTAGE_KIT as KIT,
  HEARTHFOLD_COTTAGE_VERSION,
  HEARTHFOLD_COOPER_KIT as COOPER,
  HEARTHFOLD_COOPER_VERSION,
  HEARTHFOLD_DECOR_KIT as DECOR,
  HEARTHFOLD_HERBALIST_KIT as HERBALIST,
  HEARTHFOLD_HERBALIST_VERSION,
  HEARTHFOLD_HEALER_KIT as HEALER,
  HEARTHFOLD_HEALER_VERSION,
  HEARTHFOLD_INN_KIT as INN,
  HEARTHFOLD_INN_FACADE_WINDOWS,
  HEARTHFOLD_INN_VERSION,
  HEARTHFOLD_INTERIOR_WINDOW,
  HEARTHFOLD_LOG_HOME_KIT as LOG,
  HEARTHFOLD_LOG_HOME_VERSION,
  HEARTHFOLD_MERCHANT_KIT as MERCHANT,
  HEARTHFOLD_MERCHANT_VERSION,
  HEARTHFOLD_SMITHY_KIT as SMITHY,
  HEARTHFOLD_SMITHY_VERSION,
  HEARTHFOLD_SHELF_FINISHES,
  getHearthfoldShelfFinish,
  HEARTHFOLD_CLOTH_PALETTES,
  getHearthfoldClothPalette,
  HEARTHFOLD_BEDDING_PALETTES,
  getHearthfoldBeddingPalette,
  getHearthfoldBeddingPaintMasks,
  HEARTHFOLD_TAILOR_KIT as TAILOR,
  HEARTHFOLD_TAILOR_VERSION,
  HEARTHFOLD_TAVERN_KIT as TAVERN,
  HEARTHFOLD_TAVERN_VERSION,
  HEARTHFOLD_TOWNHOUSE_KIT as TOWNHOUSE,
  HEARTHFOLD_TOWNHOUSE_VERSION,
  HEARTHFOLD_VILLAGE_SHOP_KIT as SHOP,
  HEARTHFOLD_VILLAGE_SHOP_VERSION,
  HEARTHFOLD_WEAVER_KIT as WEAVER,
  HEARTHFOLD_WEAVER_VERSION,
} from '../../config/assets/HearthfoldAssets.js';
import {
  buildingLevelElevation,
  buildingLocalToFeet,
  buildingStairs,
  isHearthfoldJettyBuilding,
} from '../BuildingModel.js';
import {
  hearthfoldAuthoredPlacement as authoredPlacement,
  hearthfoldTimberFloorPlacements,
} from './HearthfoldPlacements.js';
import { getHearthfoldVillageSupport } from '../../config/assets/HearthfoldVillageAssets.js';
import {
  hearthfoldVillageModules,
  hearthfoldVillageYardFurniture,
  hearthfoldVillageWindowFacades,
  validateHearthfoldVillageSupport,
} from './HearthfoldVillageSupport.js';

const FEET_PER_METRE = 10 / 3;
export const HEARTHFOLD_BUILDING_FLOOR_RISE_FEET = 1.5;
export const HEARTHFOLD_COTTAGE_FLOOR_RISE_FEET = HEARTHFOLD_BUILDING_FLOOR_RISE_FEET;
export const HEARTHFOLD_CHAPEL_FLOOR_RISE_FEET = 2 / 3;
const EPSILON = 1e-6;
const feet = (metres) => metres * FEET_PER_METRE;
const near = (a, b) => Number.isFinite(a) && Math.abs(a - b) < EPSILON;
const CARPENTER_SHELL = Object.freeze({
  ...KIT,
  gable: CARPENTER.gable,
  roofEave: LOG.roofEave,
  roofRidge: LOG.roofRidge,
  roofVergeEave: LOG.roofVergeEave,
});
const COOPER_SHELL = Object.freeze({ ...LOG, roofHip: COOPER.hip });
const WEAVER_SHELL = Object.freeze({
  ...SHOP,
  gable: KIT.gable,
  roofEave: LOG.roofEave,
  roofMid: WEAVER.roofMid,
  roofRidge: LOG.roofRidge,
  roofVergeEave: LOG.roofVergeEave,
  roofVergeMid: WEAVER.roofVergeMid,
  storeyBeam: TOWNHOUSE.storeyBeam,
});
const TAILOR_SHELL = Object.freeze({ ...SHOP, roofHip: TAILOR.hip });
const HERBALIST_SHELL = Object.freeze({
  ...KIT,
  wall: HERBALIST.wall,
  doorWall: HERBALIST.doorWall,
  windowWall: HERBALIST.windowWall,
  corner: HERBALIST.corner,
  gable: HERBALIST.gable,
  roofEave: LOG.roofEave,
  roofRidge: LOG.roofRidge,
  roofVergeEave: LOG.roofVergeEave,
});
const HEALER_SHELL = Object.freeze({
  ...SHOP,
  gable: KIT.gable,
  roofMid: TOWNHOUSE.roofMid,
  roofVergeMid: TOWNHOUSE.roofVergeMid,
});
const INN_SHELL = Object.freeze({
  ...HERBALIST_SHELL,
  gable: KIT.gable,
  roofEave: SHOP.roofEave,
  roofMid: TOWNHOUSE.roofMid,
  roofRidge: SHOP.roofRidge,
  roofVergeEave: SHOP.roofVergeEave,
  roofVergeMid: TOWNHOUSE.roofVergeMid,
  storeyBeam: TOWNHOUSE.storeyBeam,
});
const TAVERN_SHELL = Object.freeze({
  ...HERBALIST_SHELL,
  roofEave: SHOP.roofEave,
  roofRidge: SHOP.roofRidge,
  roofVergeEave: SHOP.roofVergeEave,
});
const MERCHANT_SHELL = Object.freeze({
  ...SHOP,
  gable: KIT.gable,
  roofMid: TOWNHOUSE.roofMid,
  roofVergeMid: TOWNHOUSE.roofVergeMid,
  storeyBeam: TOWNHOUSE.storeyBeam,
});
const BARN_SHELL = Object.freeze({
  ...CARPENTER_SHELL,
  wall: BARN.wall,
  gable: KIT.gable,
  roofMid: WEAVER.roofMid,
  roofVergeMid: WEAVER.roofVergeMid,
});
const FARMHOUSE_SHELL = Object.freeze({
  ...KIT,
  roofEave: SHOP.roofEave,
  roofMid: TOWNHOUSE.roofMid,
  roofRidge: SHOP.roofRidge,
  roofVergeEave: SHOP.roofVergeEave,
  roofVergeMid: TOWNHOUSE.roofVergeMid,
});
const PROFILES = Object.freeze({
  [HEARTHFOLD_COTTAGE_VERSION]: Object.freeze({
    name: 'Hearthfold Cottage',
    length: 6,
    width: 6,
    doorU: 31 / 60,
    kit: KIT,
    chimney: true,
  }),
  [HEARTHFOLD_LOG_HOME_VERSION]: Object.freeze({
    name: 'Hearthfold Log Home',
    length: 6,
    width: 4,
    doorU: 1 / 2,
    kit: LOG,
    chimney: true,
    reverseInteriorWalls: true,
  }),
  [HEARTHFOLD_VILLAGE_SHOP_VERSION]: Object.freeze({
    name: 'Hearthfold Village Shop',
    length: 8,
    width: 4,
    doorU: 3 / 8,
    kit: SHOP,
    chimney: false,
  }),
  [HEARTHFOLD_TOWNHOUSE_VERSION]: Object.freeze({
    name: 'Hearthfold Townhouse',
    length: 8,
    width: 6,
    doorU: 3 / 8,
    kit: TOWNHOUSE,
    upperKit: KIT,
    storeys: 2,
    chimney: true,
  }),
  [HEARTHFOLD_SMITHY_VERSION]: Object.freeze({
    name: 'Hearthfold Blacksmith',
    length: 7,
    width: 5,
    doorU: 2.3 / 7,
    doorWidth: 2.4,
    doorHeight: 8,
    roof: 'none',
    roofRiseFeet: 5,
    kit: SMITHY,
  }),
  [HEARTHFOLD_BAKERY_VERSION]: Object.freeze({
    name: 'Hearthfold Bakery',
    length: 8,
    width: 6,
    doorU: 3 / 8,
    kit: Object.freeze({ ...TOWNHOUSE, shopfront: SHOP.shopfront }),
    chimney: true,
  }),
  [HEARTHFOLD_CARPENTER_VERSION]: Object.freeze({
    name: 'Hearthfold Carpenter',
    length: 8,
    width: 4,
    doorU: 41 / 80,
    doorWidth: 2.4,
    doorHeight: 8,
    kit: CARPENTER_SHELL,
  }),
  [HEARTHFOLD_COOPER_VERSION]: Object.freeze({
    name: 'Hearthfold Cooper',
    length: 6,
    width: 4,
    doorU: 1 / 2,
    kit: COOPER_SHELL,
    roof: 'hipped',
    reverseInteriorWalls: true,
  }),
  [HEARTHFOLD_WEAVER_VERSION]: Object.freeze({
    name: 'Hearthfold Weaver',
    length: 8,
    width: 6,
    doorU: 3 / 8,
    kit: WEAVER_SHELL,
    upperKit: KIT,
    storeys: 2,
  }),
  [HEARTHFOLD_TAILOR_VERSION]: Object.freeze({
    name: 'Hearthfold Tailor',
    length: 8,
    width: 4,
    doorU: 3 / 8,
    kit: TAILOR_SHELL,
    roof: 'hipped',
  }),
  [HEARTHFOLD_HERBALIST_VERSION]: Object.freeze({
    name: 'Hearthfold Herbalist',
    length: 6,
    width: 4,
    doorU: 1 / 2,
    kit: HERBALIST_SHELL,
  }),
  [HEARTHFOLD_HEALER_VERSION]: Object.freeze({
    name: 'Hearthfold Healer',
    length: 6,
    width: 6,
    doorU: 1 / 2,
    kit: HEALER_SHELL,
    chimney: true,
  }),
  [HEARTHFOLD_INN_VERSION]: Object.freeze({
    name: 'Hearthfold Inn',
    length: 12,
    width: 6,
    doorU: 1 / 4,
    kit: INN_SHELL,
    upperKit: KIT,
    storeys: 2,
  }),
  [HEARTHFOLD_TAVERN_VERSION]: Object.freeze({
    name: 'Hearthfold L-shaped Tavern',
    length: 8,
    width: 8,
    doorU: 1 / 8,
    roofRiseFeet: 20 / 3,
    kit: TAVERN_SHELL,
  }),
  [HEARTHFOLD_MERCHANT_VERSION]: Object.freeze({
    name: 'Hearthfold Merchant Residence',
    length: 10,
    width: 6,
    doorU: 3 / 10,
    kit: MERCHANT_SHELL,
    upperKit: KIT,
    storeys: 2,
    chimney: true,
  }),
  [HEARTHFOLD_BARN_VERSION]: Object.freeze({
    name: 'Hearthfold Barn',
    length: 10,
    width: 6,
    doorU: 41 / 100,
    doorWidth: 2.4,
    doorHeight: 8,
    kit: BARN_SHELL,
  }),
  [HEARTHFOLD_CHAPEL_VERSION]: Object.freeze({
    name: 'Hearthfold Chapel',
    length: 8,
    width: 8,
    heightFeet: 20,
    doorU: 1 / 4,
    doorWidth: 2.08,
    doorHeight: feet(2.26),
    roofRiseFeet: feet(5.66),
    singleTallFloor: true,
    kit: CHAPEL,
  }),
  [HEARTHFOLD_FARMHOUSE_VERSION]: Object.freeze({
    name: 'Hearthfold Farmhouse',
    length: 10,
    width: 6,
    doorU: 31 / 100,
    kit: FARMHOUSE_SHELL,
    chimney: true,
  }),
  [HEARTHFOLD_STABLE_VERSION]: Object.freeze({
    name: 'Hearthfold Stable',
    length: 12,
    width: 6,
    doorU: 41 / 120,
    doorWidth: 2.4,
    doorHeight: 8,
    kit: BARN_SHELL,
  }),
  [HEARTHFOLD_GRANARY_VERSION]: Object.freeze({
    name: 'Hearthfold Granary',
    length: 8,
    width: 4,
    doorU: 3 / 8,
    kit: COOPER_SHELL,
    roof: 'hipped',
    reverseInteriorWalls: true,
  }),
});
const entryFor = (profile) => ({
  u: profile.doorU,
  widthFeet: feet(profile.doorWidth ?? 1),
  heightFeet: profile.doorHeight ?? 7,
});

function createHearthfoldBuilding(
  version,
  { id, xFeet, zFeet, baseFeet, angleRadians = 0, levelEntrance = false }
) {
  const profile = PROFILES[version];
  return {
    id,
    kind: 'building',
    name: profile.name,
    source: 'generated',
    xFeet,
    zFeet,
    baseFeet,
    angleRadians,
    lengthFeet: feet(profile.length),
    widthFeet: feet(profile.width),
    heightFeet: profile.heightFeet ?? (profile.storeys ?? 1) * 10,
    building: {
      ...(profile.singleTallFloor
        ? { version: 3, levels: [{ id: 0, elevationFeet: 0, openings: [] }], nextLevelId: 1 }
        : {}),
      roof: profile.roof ?? 'gable',
      roofRiseFeet: profile.roofRiseFeet ?? feet(profile.width / 2),
      autoWindows: false,
      stairs: profile.storeys === 2,
      entryDoor: entryFor(profile),
      ...(levelEntrance ? { entranceStyle: 'level' } : {}),
    },
    appearance: { ...getConstructionAppearance('town'), kit: version },
  };
}

export function createHearthfoldCottage(options) {
  return createHearthfoldBuilding(HEARTHFOLD_COTTAGE_VERSION, options);
}

export function createHearthfoldLogHome(options) {
  return createHearthfoldBuilding(HEARTHFOLD_LOG_HOME_VERSION, options);
}

export function createHearthfoldVillageShop(options) {
  return createHearthfoldBuilding(HEARTHFOLD_VILLAGE_SHOP_VERSION, options);
}

export function createHearthfoldTownhouse(options) {
  return createHearthfoldBuilding(HEARTHFOLD_TOWNHOUSE_VERSION, options);
}

export function createHearthfoldSmithy(options) {
  return createHearthfoldBuilding(HEARTHFOLD_SMITHY_VERSION, options);
}

export function createHearthfoldBakery(options) {
  return createHearthfoldBuilding(HEARTHFOLD_BAKERY_VERSION, options);
}

export function createHearthfoldCarpenter(options) {
  return createHearthfoldBuilding(HEARTHFOLD_CARPENTER_VERSION, options);
}

export function createHearthfoldCooper(options) {
  return createHearthfoldBuilding(HEARTHFOLD_COOPER_VERSION, options);
}

export function createHearthfoldWeaver(options) {
  return createHearthfoldBuilding(HEARTHFOLD_WEAVER_VERSION, options);
}

export function createHearthfoldTailor(options) {
  return createHearthfoldBuilding(HEARTHFOLD_TAILOR_VERSION, options);
}

export function createHearthfoldHerbalist(options) {
  return createHearthfoldBuilding(HEARTHFOLD_HERBALIST_VERSION, options);
}

export function createHearthfoldHealer(options) {
  return createHearthfoldBuilding(HEARTHFOLD_HEALER_VERSION, options);
}

export function createHearthfoldInn(options) {
  return createHearthfoldBuilding(HEARTHFOLD_INN_VERSION, options);
}

export function createHearthfoldTavern(options) {
  return createHearthfoldBuilding(HEARTHFOLD_TAVERN_VERSION, options);
}

export function createHearthfoldMerchantResidence(options) {
  return createHearthfoldBuilding(HEARTHFOLD_MERCHANT_VERSION, options);
}

export function createHearthfoldBarn(options) {
  return createHearthfoldBuilding(HEARTHFOLD_BARN_VERSION, options);
}

export function createHearthfoldChapel(options) {
  return createHearthfoldBuilding(HEARTHFOLD_CHAPEL_VERSION, options);
}

export function createHearthfoldFarmhouse(options) {
  return createHearthfoldBuilding(HEARTHFOLD_FARMHOUSE_VERSION, options);
}

export function createHearthfoldStable(options) {
  return createHearthfoldBuilding(HEARTHFOLD_STABLE_VERSION, options);
}

export function createHearthfoldGranary(options) {
  return createHearthfoldBuilding(HEARTHFOLD_GRANARY_VERSION, options);
}

export function isHearthfoldCottage(spec) {
  return spec?.appearance?.kit === HEARTHFOLD_COTTAGE_VERSION;
}

export function isHearthfoldBuilding(spec) {
  return Object.hasOwn(PROFILES, spec?.appearance?.kit) || !!getHearthfoldVillageSupport(spec);
}

export function hearthfoldBuildingFloorRiseFeet(spec) {
  if (!isHearthfoldBuilding(spec)) throw new Error('Choose a Hearthfold building');
  if (getHearthfoldVillageSupport(spec))
    return feet(getHearthfoldVillageSupport(spec).floorMetres ?? 0);
  return spec.appearance.kit === HEARTHFOLD_CHAPEL_VERSION
    ? HEARTHFOLD_CHAPEL_FLOOR_RISE_FEET
    : HEARTHFOLD_BUILDING_FLOOR_RISE_FEET;
}

export function isHearthfoldOpenBuildingEntry(spec) {
  return (
    getHearthfoldVillageSupport(spec)?.nativeInterior === true ||
    [
      HEARTHFOLD_SMITHY_VERSION,
      HEARTHFOLD_CARPENTER_VERSION,
      HEARTHFOLD_BARN_VERSION,
      HEARTHFOLD_STABLE_VERSION,
    ].includes(spec?.appearance?.kit)
  );
}

export function validateHearthfoldBuilding(spec) {
  if (getHearthfoldVillageSupport(spec)) return validateHearthfoldVillageSupport(spec);
  const profile = PROFILES[spec?.appearance?.kit];
  if (!profile) return;
  const building = spec.building;
  const entry = entryFor(profile);
  const levelsValid = profile.singleTallFloor
    ? building?.version === 3 &&
      building.levels?.length === 1 &&
      building.levels[0]?.id === 0 &&
      building.levels[0]?.elevationFeet === 0 &&
      building.levels[0]?.openings?.length === 0
    : !building?.levels;
  const nativeWindowsValid =
    building?.nativeWindowLayout === 1 &&
    [
      HEARTHFOLD_CARPENTER_VERSION,
      HEARTHFOLD_BARN_VERSION,
      HEARTHFOLD_SMITHY_VERSION,
      HEARTHFOLD_STABLE_VERSION,
    ].includes(spec.appearance.kit)
      ? (() => {
          const expected = hearthfoldOpenBuildingWindowFeatures(spec);
          return (
            building.windows.length === expected.length &&
            expected.every((window) => {
              const actual = building.windows.find(({ id }) => id === window.id);
              return (
                actual &&
                Object.entries(window).every(([key, value]) =>
                  typeof value === 'number' ? near(actual[key], value) : actual[key] === value
                )
              );
            })
          );
        })()
      : !building?.nativeWindowLayout && building?.windows.length === 0;
  if (
    spec.kind !== 'building' ||
    spec.style !== 'plain' ||
    spec.ruined ||
    spec.opening ||
    !near(spec.lengthFeet, feet(profile.length)) ||
    !near(spec.widthFeet, feet(profile.width)) ||
    !near(spec.heightFeet, profile.heightFeet ?? (profile.storeys ?? 1) * 10) ||
    spec.appearance.facadeModelKey !== undefined ||
    spec.appearance.roofModelKey !== undefined ||
    !building ||
    building.roof !== (profile.roof ?? 'gable') ||
    !near(building.roofRiseFeet, profile.roofRiseFeet ?? feet(profile.width / 2)) ||
    building.autoWindows ||
    building.stairs !== (profile.storeys === 2) ||
    !levelsValid ||
    !nativeWindowsValid ||
    building.balconies.length ||
    !Object.keys(entry).every((key) => near(building.entryDoor?.[key], entry[key]))
  ) {
    const subject = isHearthfoldCottage(spec) ? 'cottage pilot' : 'building';
    throw new Error(`The Hearthfold ${subject} requires its original footprint and openings`);
  }
}

export function validateHearthfoldCottage(spec) {
  if (isHearthfoldCottage(spec)) validateHearthfoldBuilding(spec);
}

function wallFor(version, kit, side, index, count, storey) {
  if (
    [HEARTHFOLD_CARPENTER_VERSION, HEARTHFOLD_BARN_VERSION, HEARTHFOLD_STABLE_VERSION].includes(
      version
    ) &&
    side === 'south' &&
    index === 1
  )
    return CARPENTER.barnWall;
  if (storey === 0 && side === 'south' && index === 1) return kit.doorWall;
  if (
    [
      HEARTHFOLD_VILLAGE_SHOP_VERSION,
      HEARTHFOLD_BAKERY_VERSION,
      HEARTHFOLD_WEAVER_VERSION,
      HEARTHFOLD_TAILOR_VERSION,
      HEARTHFOLD_MERCHANT_VERSION,
    ].includes(version) &&
    storey === 0 &&
    side === 'south' &&
    index === 2
  )
    return kit.shopfront;
  if (version === HEARTHFOLD_COTTAGE_VERSION) {
    if (
      ((side === 'south' || side === 'north') && index !== 1) ||
      ((side === 'east' || side === 'west') && index === 1)
    )
      return kit.windowWall;
  } else if (
    (side === 'north' && (index === 0 || index === count - 1)) ||
    (version === HEARTHFOLD_LOG_HOME_VERSION && side === 'south' && index === 0) ||
    ([
      HEARTHFOLD_TOWNHOUSE_VERSION,
      HEARTHFOLD_WEAVER_VERSION,
      HEARTHFOLD_INN_VERSION,
      HEARTHFOLD_MERCHANT_VERSION,
    ].includes(version) &&
      side === 'south' &&
      index === 2) ||
    (version === HEARTHFOLD_HEALER_VERSION && side === 'south' && index !== 1) ||
    (version === HEARTHFOLD_HERBALIST_VERSION && side === 'south' && index === 0) ||
    ((side === 'east' || side === 'west') && index === 0)
  )
    return kit.windowWall;
  return kit.wall;
}

function addHearthfoldTavernModules(add, kit, interior) {
  const edges = [
    { side: 'south', x: -4, z: 4, dx: 2, dz: 0, angle: 0, count: 2, door: true },
    { side: 'east', x: 0, z: 4, dx: 0, dz: -2, angle: Math.PI / 2, count: 2 },
    { side: 'south', x: 0, z: 0, dx: 2, dz: 0, angle: 0, count: 2, inner: true },
    { side: 'east', x: 4, z: 0, dx: 0, dz: -2, angle: Math.PI / 2, count: 2 },
    { side: 'north', x: 4, z: -4, dx: -2, dz: 0, angle: Math.PI, count: 4 },
    { side: 'west', x: -4, z: -4, dx: 0, dz: 2, angle: -Math.PI / 2, count: 4 },
  ];
  for (const edge of edges) {
    const { side, x, z, dx, dz, angle, count } = edge;
    for (let index = 0; index < count; index++) {
      const window =
        (side === 'north' && index === 1) ||
        (side === 'west' && index === 2) ||
        (side === 'east' && x === 4 && index === 0) ||
        (edge.inner && index === 1);
      const wall = edge.door && index === 0 ? kit.doorWall : window ? kit.windowWall : kit.wall;
      add(wall, 'ground', side, x + dx * index, 0, z + dz * index, angle);
      if (!interior)
        add(KIT.foundation, 'ground', side, x + dx * index, -0.5, z + dz * index, angle);
    }
    if (!edge.inner) {
      add(kit.corner, 'ground', side, x, 0, z, angle);
      if (!interior) add(KIT.foundationCorner, 'ground', side, x, -0.5, z, angle);
    }
  }
  if (interior) {
    for (let x = -4; x < 4; x += 2)
      for (let z = 4; z > -4; z -= 2)
        if (!(x >= 0 && z > 0)) add(KIT.floor, 'ground', null, x, -0.012, z);
    return;
  }
  for (let index = 0; index < 4; index++) {
    const x = -4 + 2 * index;
    if (index !== 1 && index !== 2) add(kit.roofEave, 'roof', 'south', x, 3, 0);
    add(kit.roofEave, 'roof', 'north', 4 - 2 * index, 3, -4, Math.PI);
    add(kit.roofRidge, 'roof', null, x, 5, -2);
  }
  for (let index = 0; index < 2; index++) {
    add(kit.roofEave, 'roof', 'west', -4, 3, 2 * index, -Math.PI / 2);
    if (index === 0) add(kit.roofEave, 'roof', 'east', 0, 3, 4, Math.PI / 2);
    add(kit.roofRidge, 'roof', null, -2, 5, 2 * index, -Math.PI / 2);
  }
  add(TAVERN.valley, 'roof', null, 0, 3, 0);
  add(kit.gable, 'roof', 'east', 4, 3, 0, Math.PI / 2);
  add(kit.gable, 'roof', 'west', -4, 3, -4, -Math.PI / 2);
  add(kit.gable, 'roof', 'south', -4, 3, 4);
  for (const end of [-4, 4]) {
    add(kit.roofVergeEave, 'roof', 'south', end, 3, 0);
    add(kit.roofVergeEave, 'roof', 'north', end, 3, -4, Math.PI);
  }
  add(kit.roofVergeEave, 'roof', 'west', -4, 3, 4, -Math.PI / 2);
  add(kit.roofVergeEave, 'roof', 'east', 0, 3, 4, Math.PI / 2);
  add(KIT.chimneyBase, 'ground', 'north', 2, 0, -4, Math.PI);
  for (let y = 3; y < 5; y++) add(KIT.chimneyStack, 'roof', 'north', 2, y, -4.55, Math.PI);
  add(KIT.chimneyCap, 'roof', 'north', 2, 5, -4.55, Math.PI);
}

function addHearthfoldChapelModules(add, interior) {
  for (const x of [-2, 2]) {
    add(x === -2 ? CHAPEL.doorWall : CHAPEL.windowWall, 'ground', 'south', x, -0.2, 4);
    add(x === -2 ? CHAPEL.windowWall : CHAPEL.wall, 'ground', 'north', x, -0.2, -4, Math.PI);
    if (!interior) add(CHAPEL.roof, 'roof', null, x, 4.8, 0);
    if (interior) for (const z of [-2, 2]) add(CHAPEL.floor, 'ground', null, x, -0.2, z);
  }
  for (const [x, angle] of [
    [-4, -Math.PI / 2],
    [4, Math.PI / 2],
  ]) {
    add(CHAPEL.gableWall, 'ground', x < 0 ? 'west' : 'east', x, -0.2, 0, angle);
    if (!interior) add(CHAPEL.gableRoof, 'roof', x < 0 ? 'west' : 'east', x, -0.2, 0, angle);
  }
  for (const [x, z, angle] of [
    [-4, 4, 0],
    [4, 4, Math.PI / 2],
    [4, -4, Math.PI],
    [-4, -4, -Math.PI / 2],
  ])
    add(CHAPEL.corner, 'ground', null, x, -0.2, z, angle);
  if (!interior) add(CHAPEL.steps, 'ground', 'south', -2, -0.2, 4);
}

export function hearthfoldBuildingModules(
  spec,
  { interior = false, floor = spec.nativeFloor ?? 0 } = {}
) {
  if (getHearthfoldVillageSupport(spec)) {
    validateHearthfoldVillageSupport(spec);
    return hearthfoldVillageModules(spec, { interior, floor });
  }
  if (!isHearthfoldBuilding(spec)) throw new Error('Choose a Hearthfold building');
  validateHearthfoldBuilding(spec);
  const version = spec.appearance.kit;
  const profile = PROFILES[version];
  const { length, width, kit } = profile;
  const storeys = profile.storeys ?? 1;
  if (interior && (!Number.isInteger(floor) || floor < 0 || floor >= storeys))
    throw new Error('Choose an existing Hearthfold building floor');
  const parts = [];
  const add = (modelKey, layer, side, x, y, z, angleRadians = 0) =>
    parts.push({
      modelKey,
      layer,
      side,
      positionFeet: { x: feet(x), y: feet(y), z: feet(z) },
      angleRadians,
    });
  if (version === HEARTHFOLD_SMITHY_VERSION) {
    add(SMITHY.base, 'ground', null, 0.27, -0.155, 0);
    if (!interior) add(SMITHY.roof, 'roof', null, 0.27, -0.155, 0);
    add(SMITHY.quench, 'ground', null, -2, 0, 0);
    return parts;
  }
  if (version === HEARTHFOLD_TAVERN_VERSION) {
    addHearthfoldTavernModules(add, kit, interior);
    return parts;
  }
  if (version === HEARTHFOLD_CHAPEL_VERSION) {
    addHearthfoldChapelModules(add, interior);
    return parts;
  }
  const sidesFor = (span) => [
    { side: 'south', x: -length / 2, z: span / 2, dx: 2, dz: 0, angle: 0, count: length / 2 },
    {
      side: 'east',
      x: length / 2,
      z: span / 2,
      dx: 0,
      dz: -2,
      angle: Math.PI / 2,
      count: span / 2,
    },
    {
      side: 'north',
      x: length / 2,
      z: -span / 2,
      dx: -2,
      dz: 0,
      angle: Math.PI,
      count: length / 2,
    },
    {
      side: 'west',
      x: -length / 2,
      z: -span / 2,
      dx: 0,
      dz: 2,
      angle: -Math.PI / 2,
      count: span / 2,
    },
  ];
  const sides = sidesFor(width);
  const firstStorey = interior && !spec.nativeContext ? floor : 0;
  const lastStorey = interior ? floor : storeys - 1;
  for (let storey = firstStorey; storey <= lastStorey; storey++) {
    const wallKit = storey > 0 ? (profile.upperKit ?? kit) : kit;
    const y = (storey - (interior ? floor : 0)) * 3;
    const exterior = !interior || storey < floor;
    const storeySides =
      isHearthfoldJettyBuilding(spec) && storey === 0 ? sidesFor(width - 2) : sides;
    for (const { side, x, z, dx, dz, angle, count } of storeySides) {
      for (let index = 0; index < count; index++) {
        const additionalInnRoomWindow =
          version === HEARTHFOLD_INN_VERSION &&
          spec.building?.facadeWindowLayout === HEARTHFOLD_INN_FACADE_WINDOWS &&
          storey === 1 &&
          ((side === 'north' && index === 3) || (side === 'south' && index === 4));
        const wall = additionalInnRoomWindow
          ? wallKit.windowWall
          : wallFor(version, wallKit, side, index, count, storey);
        const reverse = !exterior && profile.reverseInteriorWalls;
        if (!(
          [
            HEARTHFOLD_CARPENTER_VERSION,
            HEARTHFOLD_BARN_VERSION,
            HEARTHFOLD_STABLE_VERSION,
          ].includes(version) &&
          side === 'south' &&
          index === 2
        ))
          add(
            wall,
            'ground',
            side,
            x + dx * (index + (reverse ? 1 : 0)),
            y,
            z + dz * (index + (reverse ? 1 : 0)),
            angle + (reverse ? Math.PI : 0)
          );
        if (exterior && storey === 0)
          add(KIT.foundation, 'ground', side, x + dx * index, y - 0.5, z + dz * index, angle);
        if (
          (!interior || spec.nativeContext) &&
          storey > 0 &&
          kit.storeyBeam &&
          !(isHearthfoldJettyBuilding(spec) && ['north', 'south'].includes(side))
        )
          add(kit.storeyBeam, 'ground', side, x + dx * index, y, z + dz * index, angle);
      }
      add(wallKit.corner, 'ground', side, x, y, z, angle);
      if (exterior && storey === 0) add(KIT.foundationCorner, 'ground', side, x, y - 0.5, z, angle);
    }
  }
  if (isHearthfoldJettyBuilding(spec) && (!interior || spec.nativeContext)) {
    const y = 3 - (interior ? floor * 3 : 0);
    for (const { side, x, z, dx, dz, angle, count } of sidesFor(width - 2).filter((entry) =>
      ['north', 'south'].includes(entry.side)
    )) {
      for (let index = 0; index < count; index++)
        add(INN.jettyBeam, 'ground', side, x + dx * index, y, z + dz * index, angle);
      add(INN.jettyCorner, 'ground', side, x, y, z, angle);
      add(INN.jettyCorner, 'ground', side, x + dx * count, y, z + dz * count, angle);
    }
  }
  if (interior) {
    const stairs = storeys === 2 ? buildingStairs(spec) : null;
    const floorWidth = isHearthfoldJettyBuilding(spec) && floor === 0 ? width - 2 : width;
    for (let x = -length / 2; x < length / 2; x += 2)
      for (let z = floorWidth / 2; z > -floorWidth / 2; z -= 2) {
        const minX = feet(x + length / 2);
        const maxZ = feet(z + width / 2);
        if (
          floor > 0 &&
          stairs &&
          minX < stairs.hole.max.x - EPSILON &&
          minX + feet(2) > stairs.hole.min.x + EPSILON &&
          maxZ > stairs.hole.min.z + EPSILON &&
          maxZ - feet(2) < stairs.hole.max.z - EPSILON
        )
          continue;
        add(KIT.floor, 'ground', null, x, -0.012, z);
      }
    if (stairs)
      add(
        TOWNHOUSE.stairs,
        'ground',
        null,
        stairs.path[0].x / FEET_PER_METRE - length / 2,
        floor === 0 ? 0 : -3 * floor,
        stairs.path[0].z / FEET_PER_METRE - width / 2,
        isHearthfoldJettyBuilding(spec) ? Math.PI / 2 : 0
      );
    if (version === HEARTHFOLD_INN_VERSION && floor === 1)
      for (const x of [-2, 2]) {
        add(KIT.wall, 'ground', null, x, 0, -3, -Math.PI / 2);
        add(CARPENTER.barnWall, 'ground', null, x, 0, -1, -Math.PI / 2);
      }
    return parts;
  }

  const roofBase = 3 * storeys;
  if (profile.roof === 'hipped') {
    for (const { side, x, z, angle } of sides)
      add(kit.roofHip, 'roof', side, x, roofBase, z, angle);
    for (const { side, x, z, dx, angle } of sides.filter((entry) =>
      ['south', 'north'].includes(entry.side)
    ))
      for (let index = 1; index < length / 2 - 1; index++)
        add(kit.roofEave, 'roof', side, x + dx * index, roofBase, z, angle);
  } else {
    for (const { side, x, z, angle } of sides.filter((entry) =>
      ['east', 'west'].includes(entry.side)
    ))
      add(kit.gable, 'roof', side, x, roofBase, z, angle);
    for (const { side, x, z, dx, angle } of sides.filter((entry) =>
      ['south', 'north'].includes(entry.side)
    )) {
      const direction = side === 'south' ? -1 : 1;
      for (let index = 0; index < length / 2; index++) {
        add(kit.roofEave, 'roof', side, x + dx * index, roofBase, z, angle);
        if (width === 6)
          add(kit.roofMid, 'roof', side, x + dx * index, roofBase + 2, z + direction * 2, angle);
      }
      for (const end of [-length / 2, length / 2]) {
        add(kit.roofVergeEave, 'roof', side, end, roofBase, z, angle);
        if (width === 6)
          add(kit.roofVergeMid, 'roof', side, end, roofBase + 2, z + direction * 2, angle);
      }
    }
  }
  const ridgeY = roofBase + width / 2;
  const hipInset = profile.roof === 'hipped' ? width / 2 : 0;
  for (let x = -length / 2 + hipInset; x < length / 2 - hipInset; x += 2)
    add(kit.roofRidge, 'roof', null, x, ridgeY, 0);
  if (profile.chimney) {
    add(KIT.chimneyBase, 'ground', 'north', 0, 0, -width / 2, Math.PI);
    for (let y = 3; y < ridgeY - (width === 6 ? 1 : 0); y++)
      add(KIT.chimneyStack, 'roof', 'north', 0, y, -width / 2 - 0.55, Math.PI);
    add(
      KIT.chimneyCap,
      'roof',
      'north',
      0,
      ridgeY - (width === 6 ? 1 : 0),
      -width / 2 - 0.55,
      Math.PI
    );
  }
  return parts;
}

export function hearthfoldCottageModules(spec, options) {
  if (!isHearthfoldCottage(spec)) throw new Error('Choose a Hearthfold cottage');
  return hearthfoldBuildingModules(spec, options);
}

export function applyHearthfoldShelfFinishes(placements, map, version, floor = 0) {
  const profile =
    PROFILES[version] ?? getHearthfoldVillageSupport({ appearance: { kit: version } });
  if (
    !Array.isArray(placements) ||
    !profile ||
    !Number.isInteger(floor) ||
    floor < 0 ||
    floor >= (profile.storeys ?? 1) ||
    !Number.isInteger(map?.grid?.cols) ||
    map.grid.cols < 1
  )
    throw new Error('Shelf finishes require a supported Hearthfold building floor');
  const shelves = placements.filter(({ modelKey }) => modelKey === SHOP.shelves);
  const { green, wood, blue, burgundy } = HEARTHFOLD_SHELF_FINISHES;
  const mixed = [wood, blue, green, burgundy, wood, green, blue, wood, burgundy];
  const accent = [
    HEARTHFOLD_INN_VERSION,
    HEARTHFOLD_TAVERN_VERSION,
    HEARTHFOLD_BAKERY_VERSION,
  ].includes(version)
    ? burgundy
    : version === HEARTHFOLD_HEALER_VERSION
      ? green
      : blue;
  for (const [index, shelf] of shelves.entries()) {
    if (getHearthfoldShelfFinish(shelf.variantKey)) continue;
    if (shelf.variantKey && shelf.variantKey !== SHOP.shelves) continue;
    let finish;
    if (version === HEARTHFOLD_HERBALIST_VERSION) finish = index % 4 === 3 ? wood : green;
    else if (version === HEARTHFOLD_WEAVER_VERSION)
      finish = mixed[(index + floor * 3) % mixed.length];
    else if (version === HEARTHFOLD_TAILOR_VERSION) finish = index % 4 === 3 ? wood : blue;
    else if (
      version === HEARTHFOLD_VILLAGE_SHOP_VERSION ||
      (version === HEARTHFOLD_MERCHANT_VERSION && floor === 0)
    ) {
      const x = 5 * (shelf.gridX + 0.5 + (shelf.gridOffsetX ?? 0));
      if (!Number.isFinite(x)) throw new Error('A shop shelf has an invalid section position');
      const width = map.grid.cols * 5;
      finish = x < width * 0.45 ? green : x < width * 0.7 ? wood : blue;
    } else finish = shelves.length > 1 && index === Math.floor(shelves.length / 2) ? accent : wood;
    shelf.variantKey = finish.variantKey;
  }
  return placements;
}

export function applyHearthfoldTailorClothPalettes(placements) {
  if (!Array.isArray(placements)) throw new Error('Tailor cloth palettes require saved placements');
  const palettes = Object.values(HEARTHFOLD_CLOTH_PALETTES);
  const bolts = placements.filter(({ modelKey }) => modelKey === TAILOR.cloth);
  for (const [index, bolt] of bolts.entries()) {
    if (getHearthfoldClothPalette(bolt.variantKey)) continue;
    if (bolt.variantKey && bolt.variantKey !== TAILOR.cloth) continue;
    bolt.variantKey = palettes[index % palettes.length].variantKey;
  }
  return placements;
}

export function applyHearthfoldBeddingPalettes(placements) {
  if (!Array.isArray(placements)) throw new Error('Bedding palettes require saved placements');
  const palettes = Object.values(HEARTHFOLD_BEDDING_PALETTES);
  const beds = placements.filter(({ modelKey }) => getHearthfoldBeddingPaintMasks(modelKey));
  for (const [index, bed] of beds.entries()) {
    if (getHearthfoldBeddingPalette(bed.variantKey)) continue;
    if (bed.variantKey && bed.variantKey !== bed.modelKey) continue;
    bed.variantKey = palettes[index % palettes.length].variantKey;
  }
  return placements;
}

export function hearthfoldPlayableTavernPlacements(map, { richDecor = false } = {}) {
  if (
    map?.grid?.cols !== 12 ||
    map.grid.rows !== 9 ||
    !Array.isArray(map.grid.interiorMask) ||
    map.grid.interiorMask.length !== 9 ||
    map.grid.interiorMask.some(
      (row, z) =>
        !Array.isArray(row) ||
        row.length !== 12 ||
        row.some((inside, x) => inside !== (z < 4 || x < 4))
    )
  )
    throw new Error('The playable tavern needs its original L-shaped floor');
  const tile = feet(2);
  const placements = [];
  const addFloor = (x, z, scale = 1) => {
    const placement = authoredPlacement(map, KIT.floor, { x, y: -0.04, z }, 0, 'path');
    for (const axis of ['x', 'y', 'z']) placement.persistedScale[axis] *= scale;
    placements.push(placement);
  };
  for (let z = 1; z <= 3; z++) for (let x = 0; x < 9; x++) addFloor(x * tile, z * tile);
  for (let z = 1; z <= 3; z++) for (let x = 0; x < 3; x++) addFloor(x * tile, 20 + z * tile);
  for (let x = 0; x < 4; x++) addFloor(x * 5, 45, 0.75);
  const furnishings = [
    ...(richDecor
      ? [
          ...[47.5, 52.5, 57.5].map((x) => [SHOP.shelves, x, 0.65, 0, 'structure']),
          [SHOP.barrel, 58, 4, 0, 'structure'],
          ...[42.5, 47.5, 52.5, 57.5].map((x) => [TAVERN.stool, x, 13.7, 0, 'structure']),
          ...[43.5, 48.5, 53.5].map((x) => [TAVERN.mugs, x, 10.9, 0, 'path', 3.25]),
          ...[46, 51, 56].map((x) => [DECOR.bottles, x, 10.9, 0, 'path', 3.25]),
          ...[3.7, 11.15, 18.6, 26.05, 40].flatMap((z) => [
            [LOG.table, 3.5, z, 0, 'structure'],
            [TOWNHOUSE.bench, 2.65, z - 2.7, 0, 'structure'],
            [TOWNHOUSE.bench, 2.65, z + 2.7, Math.PI, 'structure'],
            [TAVERN.mugs, 3.5, z, 0, 'path', 2.55],
          ]),
          ...[
            [21, 4.5],
            [21.5, 12.5],
            [30.5, 12.5],
          ].flatMap(([x, z]) => [
            [LOG.table, x, z, 0, 'structure'],
            [KIT.chair, x - 3.2, z, Math.PI / 2, 'structure'],
            [KIT.chair, x + 3.2, z, -Math.PI / 2, 'structure'],
            [TAVERN.mugs, x - 0.65, z, 0, 'path', 2.55],
            [DECOR.candles, x + 0.65, z, 0, 'path', 2.55],
          ]),
        ]
      : [
          [SHOP.counter, 48, 5, 0, 'structure'],
          [TAVERN.mugs, 48, 5, 0, 'path', 2.55],
          [SHOP.barrel, 56, 5, 0, 'structure'],
          [SHOP.shelves, 59.2, 12, -Math.PI / 2, 'structure'],
          [TAVERN.stool, 43, 10, 0, 'structure'],
          [TAVERN.stool, 48, 10, 0, 'structure'],
          [TAVERN.stool, 53, 10, 0, 'structure'],
        ]),
    [KIT.hearth, 30, richDecor ? 2.08 : 3.2, 0, 'structure'],
    [KIT.rug, 30, 9, 0, 'path'],
    ...(richDecor
      ? []
      : [
          [LOG.table, 12.5, 7.5, 0, 'structure'],
          [KIT.chair, 9, 7.5, Math.PI / 2, 'structure'],
          [KIT.chair, 16, 7.5, -Math.PI / 2, 'structure'],
          [LOG.table, 7.5, 27.5, 0, 'structure'],
          [TOWNHOUSE.bench, 2.8, 27.5, Math.PI / 2, 'structure'],
          [KIT.chair, 11, 27.5, -Math.PI / 2, 'structure'],
          [LOG.table, 7.5, 37.5, 0, 'structure'],
          [KIT.chair, 4, 37.5, Math.PI / 2, 'structure'],
          [KIT.chair, 11, 37.5, -Math.PI / 2, 'structure'],
        ]),
    [TAVERN.chandelier, 23, 10, 0, 'path', 9],
    [TAVERN.chandelier, 10, 31, 0, 'path', 9],
    [TAVERN.interiorWindow, 42.5, 0, 0, 'path', 2.5],
    [TAVERN.interiorWindow, 60, 7.5, -Math.PI / 2, 'path', 2.5],
    [TAVERN.interiorWindow, 37.5, 20, Math.PI, 'path', 2.5],
    [TAVERN.interiorWindow, 0, 32.5, Math.PI / 2, 'path', 2.5],
  ];
  for (const [modelKey, x, z, angle, type, y = 0] of furnishings)
    placements.push(authoredPlacement(map, modelKey, { x, y, z }, angle, type));
  return applyHearthfoldShelfFinishes(placements, map, HEARTHFOLD_TAVERN_VERSION);
}

export function hearthfoldPlayableChapelPlacements(
  map,
  spec,
  { richDecor = false, accessibleWindows = false } = {}
) {
  if (map?.grid?.cols !== 10 || map.grid.rows !== 8)
    throw new Error('The playable chapel needs its original nave');
  const placements = [];
  for (const x of [5, 15, 25, 35, 45])
    for (const z of [5, 15, 25, 35]) {
      const floor = authoredPlacement(map, CHAPEL.interiorFloor, { x, y: 0.01, z }, 0, 'path');
      for (const axis of ['x', 'y', 'z']) floor.persistedScale[axis] *= 0.75;
      placements.push(floor);
    }
  for (const [modelKey, x, z, angle] of [
    [CHAPEL.altar, 45, 20, Math.PI / 2],
    ...[9, 31].flatMap((z) =>
      (richDecor ? [16.5, 24, 31.5] : [17, 26, 35]).flatMap((x) =>
        [-2.75, 2.75].map((offset) => [CHAPEL.pew, x, z + offset, Math.PI / 2])
      )
    ),
    [CHAPEL.candles, 44, 7, -Math.PI / 2],
    [CHAPEL.candles, 44, 33, -Math.PI / 2],
  ])
    placements.push(authoredPlacement(map, modelKey, { x, y: 0, z }, angle, 'structure'));
  if (richDecor) {
    placements.push(
      authoredPlacement(map, DECOR.offering, { x: 25, y: 0, z: 1.85 }, 0, 'structure')
    );
    placements.push(authoredPlacement(map, DECOR.candles, { x: 25, y: 3.58, z: 1.85 }, 0, 'path'));
  }
  for (const [x, z, angle] of [
    [12.5, 0, 0],
    [37.5, 40, Math.PI],
    ...(richDecor || accessibleWindows
      ? [
          [0, 12.5, Math.PI / 2],
          [0, 27.5, Math.PI / 2],
          [50, 12.5, -Math.PI / 2],
          [50, 27.5, -Math.PI / 2],
        ]
      : []),
  ]) {
    const gable = Math.abs(Math.sin(angle)) > 0.5;
    const window = authoredPlacement(
      map,
      CHAPEL.interiorWindow,
      { x, y: gable ? 2.45 : 0, z },
      angle,
      'path'
    );
    for (const axis of ['x', 'y', 'z']) window.persistedScale[axis] *= gable ? 0.7 : 0.6;
    placements.push(window);
  }
  return placements;
}

export function hearthfoldPlayableShopPlacements(map, spec, { richDecor = false } = {}) {
  if (map?.grid?.cols !== 7 || map.grid.rows !== 5)
    throw new Error('The playable village shop needs its original floor');
  const placements = hearthfoldTimberFloorPlacements(map);
  const furnishings = richDecor
    ? [
        [SHOP.counter, 19, 12.5, 0, 'structure'],
        [MERCHANT.scales, 17.5, 12.5, 0, 'path', 2.55],
        [DECOR.jars, 20.5, 12.5, 0, 'path', 2.55],
        [KIT.chair, 19, 8.5, 0, 'structure'],
        ...[7.5, 12.5, 17.5, 22.5, 27.5].map((x) => [SHOP.shelves, x, 0.65, 0, 'structure']),
        [SHOP.shelves, 34.35, 12.5, -Math.PI / 2, 'structure'],
        [SHOP.shelves, 0.65, 22.5, Math.PI / 2, 'structure'],
        [SHOP.shelves, 7.5, 24.35, Math.PI, 'structure'],
        [KIT.bookshelf, 0.75, 13, Math.PI / 2, 'structure'],
        [MERCHANT.apples, 27.5, 22.5, 0, 'structure'],
        [DECOR.pears, 32, 23, 0, 'structure'],
        [SHOP.barrel, 3, 20, 0, 'structure'],
        [SHOP.crate, 2.5, 17.5, 0, 'structure'],
        [LOG.table, 8, 12.5, 0, 'structure'],
        [DECOR.jars, 8, 13.4, 0, 'path', 2.55],
        [DECOR.bowls, 8, 11.8, 0, 'path', 2.55],
      ]
    : [
        [SHOP.counter, 19, 5, 0, 'structure'],
        [MERCHANT.scales, 19, 5, 0, 'path', 2.55],
        [KIT.chair, 19, 2, 0, 'structure'],
        [SHOP.shelves, 34.2, 10, -Math.PI / 2, 'structure'],
        [KIT.bookshelf, 2, 13, Math.PI / 2, 'structure'],
        [MERCHANT.apples, 29, 4, 0, 'structure'],
        [SHOP.barrel, 28, 8, 0, 'structure'],
        [SHOP.crate, 33, 21, 0, 'structure'],
        [LOG.table, 12.5, 12.5, 0, 'structure'],
        [TAVERN.mugs, 12.5, 12.5, 0, 'path', 2.55],
        [KIT.wovenRug, 14, 18, 0, 'path'],
      ];
  for (const [modelKey, x, z, angle, type, y = 0] of [
    ...furnishings,
    [HEARTHFOLD_INTERIOR_WINDOW, 4.5, 0, 0, 'path', 2.5],
    [HEARTHFOLD_INTERIOR_WINDOW, 30.5, 0, 0, 'path', 2.5],
    [HEARTHFOLD_INTERIOR_WINDOW, 21.9, 25, Math.PI, 'path', 2.5],
    [HEARTHFOLD_INTERIOR_WINDOW, 35, 18.75, -Math.PI / 2, 'path', 2.5],
    [HEARTHFOLD_INTERIOR_WINDOW, 0, 6.25, Math.PI / 2, 'path', 2.5],
  ])
    placements.push(authoredPlacement(map, modelKey, { x, y, z }, angle, type));
  return applyHearthfoldShelfFinishes(placements, map, HEARTHFOLD_VILLAGE_SHOP_VERSION);
}

function addProjectedInteriorWindows(placements, map, spec, width, depth, floor = 0) {
  const sides = {
    north: { angle: 0, position: (u) => ({ x: u * width, z: 0 }) },
    east: { angle: -Math.PI / 2, position: (u) => ({ x: width, z: u * depth }) },
    south: { angle: Math.PI, position: (u) => ({ x: u * width, z: depth }) },
    west: { angle: Math.PI / 2, position: (u) => ({ x: 0, z: u * depth }) },
  };
  for (const part of hearthfoldBuildingWindowModules(spec, floor)) {
    const side = sides[part.side];
    if (!side) throw new Error('A Hearthfold window has an unsupported wall');
    const center = {
      x: part.positionFeet.x + feet(1) * Math.cos(part.angleRadians),
      z: part.positionFeet.z - feet(1) * Math.sin(part.angleRadians),
    };
    const u =
      part.side === 'north' || part.side === 'south'
        ? (center.x + spec.lengthFeet / 2) / spec.lengthFeet
        : (center.z + spec.widthFeet / 2) / spec.widthFeet;
    const point = side.position(u);
    const along = ['north', 'south'].includes(part.side) ? 'x' : 'z';
    const extent = along === 'x' ? width : depth;
    point[along] = Math.min(extent - 2.5, Math.floor(point[along] / 5) * 5 + 2.5);
    placements.push(
      authoredPlacement(map, HEARTHFOLD_INTERIOR_WINDOW, { ...point, y: 2.5 }, side.angle, 'path')
    );
  }
}

export function hearthfoldBuildingWindowModules(spec, floor = 0) {
  if (getHearthfoldVillageSupport(spec)) return hearthfoldVillageWindowFacades(spec, floor);
  const profile = PROFILES[spec?.appearance?.kit];
  if (!profile || !Number.isInteger(floor) || floor < 0 || floor >= (profile.storeys ?? 1))
    throw new Error('Choose a supported Hearthfold building floor');
  const kit = floor ? (profile.upperKit ?? profile.kit) : profile.kit;
  const keys = [kit.windowWall, ...(floor === 0 && kit.shopfront ? [kit.shopfront] : [])];
  const elevation =
    spec.appearance.kit === HEARTHFOLD_CHAPEL_VERSION
      ? -HEARTHFOLD_CHAPEL_FLOOR_RISE_FEET
      : floor * 10;
  return hearthfoldBuildingModules(spec).filter(
    (part) => keys.includes(part.modelKey) && near(part.positionFeet.y, elevation)
  );
}

export function hearthfoldBuildingWindowFacades(spec, floor = 0) {
  if (getHearthfoldVillageSupport(spec)) return hearthfoldVillageWindowFacades(spec, floor);
  if (Math.abs(spec.angleRadians) > EPSILON)
    throw new Error('The Hearthfold windows require an aligned exterior');
  const chapel = spec.appearance.kit === HEARTHFOLD_CHAPEL_VERSION;
  const elevation = buildingLevelElevation(spec, floor);
  const directions = {
    north: { x: 0, z: -1 },
    east: { x: 1, z: 0 },
    south: { x: 0, z: 1 },
    west: { x: -1, z: 0 },
  };
  const parts = hearthfoldBuildingWindowModules(spec, floor).map((part) => ({
    ...part,
    widthFeet: 4,
    sillFeet: 2.5,
    heightFeet: 5,
  }));
  if (chapel && floor === 0)
    for (const gable of hearthfoldBuildingModules(spec).filter(
      ({ modelKey }) => modelKey === CHAPEL.gableWall
    ))
      for (const metres of [-2.15, 2.15]) {
        const offset = feet(metres);
        parts.push({
          ...gable,
          positionFeet: {
            ...gable.positionFeet,
            x: gable.positionFeet.x + offset * Math.cos(gable.angleRadians),
            z: gable.positionFeet.z - offset * Math.sin(gable.angleRadians),
          },
          widthFeet: feet(0.58),
          sillFeet: 4.5,
          heightFeet: feet(1.88),
          maxCreatureSize: 'small',
        });
      }
  return parts.map((part) => {
    const direction = directions[part.side];
    const wall = buildingLocalToFeet(spec, {
      x: part.positionFeet.x + (chapel ? 0 : feet(1) * Math.cos(part.angleRadians)),
      y: elevation,
      z: part.positionFeet.z - (chapel ? 0 : feet(1) * Math.sin(part.angleRadians)),
    });
    if (chapel) {
      wall.x += direction.x * (4 / 3);
      wall.z += direction.z * (4 / 3);
    }
    return { ...part, wall, thickness: chapel ? 8 / 3 : 1 };
  });
}

export function hearthfoldOpenBuildingWindowFeatures(spec) {
  if (
    ![
      HEARTHFOLD_CARPENTER_VERSION,
      HEARTHFOLD_BARN_VERSION,
      HEARTHFOLD_SMITHY_VERSION,
      HEARTHFOLD_STABLE_VERSION,
    ].includes(spec?.appearance?.kit)
  )
    throw new Error('Choose an open Hearthfold workshop or barn');
  if (spec.appearance.kit === HEARTHFOLD_SMITHY_VERSION)
    return [
      {
        id: 'native-0',
        floor: 0,
        side: 'north',
        u: 11 / 28,
        widthFeet: 2,
        heightFeet: 2.8,
        sillFeet: feet(1.595),
      },
    ];
  const source = {
    ...spec,
    building: { ...spec.building, windows: [], nativeWindowLayout: undefined },
  };
  return hearthfoldBuildingWindowModules(source).map((part, index) => {
    const horizontal = ['north', 'south'].includes(part.side);
    const along = horizontal ? 'x' : 'z';
    const span = horizontal ? spec.lengthFeet : spec.widthFeet;
    const center = {
      x: part.positionFeet.x + feet(1) * Math.cos(part.angleRadians),
      z: part.positionFeet.z - feet(1) * Math.sin(part.angleRadians),
    };
    return {
      id: `native-${index}`,
      floor: 0,
      side: part.side,
      u: (center[along] + span / 2) / span,
      widthFeet: 4,
      heightFeet: 5,
      sillFeet: 2.5,
    };
  });
}

const FARMHOUSE_FURNISHINGS = [
  [TOWNHOUSE.bed, 13, 3.78, 0, 'structure'],
  [INN.nightstand, 9.05, 1.25, 0, 'structure'],
  [DECOR.candles, 9.05, 1.25, 0, 'path', 2.08],
  [KIT.wovenRug, 7.5, 11.5, 0, 'path'],
  [INN.bunkBed, 23, 10.91, Math.PI, 'structure'],
  [INN.bunkBed, 32.45, 3.59, 0, 'structure'],
  [TOWNHOUSE.wardrobe, 32.5, 13.7, Math.PI, 'structure'],
  [INN.blanketChest, 22.5, 1.2, 0, 'structure'],
  [KIT.wovenRug, 27.5, 11.5, 0, 'path'],
  [KIT.table, 20.5, 25, 0, 'structure'],
  ...[19.2, 21.8].flatMap((x) => [
    [KIT.chair, x, 22, 0, 'structure'],
    [KIT.chair, x, 28, Math.PI, 'structure'],
  ]),
  [KIT.chair, 16.5, 25, Math.PI / 2, 'structure'],
  [KIT.chair, 24.5, 25, -Math.PI / 2, 'structure'],
  [DECOR.bread, 20, 25, 0, 'path', 2.75],
  [DECOR.bowls, 21.5, 25, 0, 'path', 2.75],
  [KIT.hearth, 32.5, 32.79, Math.PI, 'structure'],
  [KIT.table, 35, 23, 0, 'structure'],
  [DECOR.bowls, 35.8, 23, 0, 'path', 2.75],
  [DECOR.bread, 34, 23, 0, 'path', 2.75],
  [DECOR.flour, 38, 32.5, 0, 'structure'],
  [DECOR.sofa, 1.47, 25.5, Math.PI / 2, 'structure'],
  [LOG.table, 7.5, 25.5, 0, 'structure'],
  [DECOR.candles, 7.5, 25.5, 0, 'path', 2.55],
  [KIT.bookshelf, 49.25, 32.5, -Math.PI / 2, 'structure'],
  ...[7.5, 12.5].map((z) => [SHOP.shelves, 36.2, z, Math.PI / 2, 'structure']),
  [SHOP.shelves, 7.5, 34.35, Math.PI, 'structure'],
  [BAKERY.grain, 47.5, 7.5, 0, 'structure'],
  [BAKERY.grain, 47.5, 10, 0, 'structure'],
  [SHOP.crate, 37.5, 2.5, 0, 'structure'],
  [SHOP.crate, 37.5, 2.5, 0, 'structure', 1.61],
  [SHOP.barrel, 47.5, 13, 0, 'structure'],
  [INN.doorFrame, 7.5, 15, 0, 'path'],
  [INN.doorFrame, 27.5, 15, 0, 'path'],
  [INN.doorFrame, 42.5, 15, 0, 'path'],
];
const GRANARY_FURNISHINGS = [
  ...[
    [12.3, 1.2, Math.PI / 2 + 0.1],
    [14.6, 1.25, Math.PI - 0.12],
    [16.9, 1.3, -Math.PI / 2 - 0.08],
    [2.1, 3.9, Math.PI / 2 + 0.1],
    [12.8, 3.6, Math.PI + 0.1],
    [15.15, 3.65, -Math.PI / 2 + 0.12],
    [17.5, 3.55, 0.06],
    [19.85, 3.5, Math.PI / 2 - 0.12],
    [38.6, 3.9, Math.PI + 0.11],
    [26.1, 1.18, -Math.PI / 2 - 0.13],
    [28.4, 1.22, 0.12],
    [24.1, 3.55, Math.PI / 2 + 0.1],
    [26.45, 3.65, Math.PI - 0.08],
    [28.75, 3.5, -Math.PI / 2 + 0.11],
    [26, 11.1, Math.PI + 0.09],
    [28.3, 12, -Math.PI / 2 + 0.08],
    [27, 14.4, 0.17],
  ].map(([x, z, angle]) => [BAKERY.grain, x, z, angle, 'structure']),
  ...[
    [1.5, 1.1, 0, 3],
    [38.4, 1.1, 0, 2],
    [2.2, 22.4, 0.12, 2],
    [5.5, 23.2, Math.PI / 2 + 0.03, 3],
    [8.6, 22.4, -0.14, 1],
    [27.4, 22.6, -0.16, 3],
    [31.1, 23.4, Math.PI + 0.1, 1],
    [34.2, 22.2, Math.PI / 2 - 0.06, 2],
    [18, 12, 0.05, 3],
    [23, 12.8, Math.PI + 0.08, 2],
    [37.5, 23.1, -0.12, 1],
  ].flatMap(([x, z, angle, count]) =>
    Array.from({ length: count }, (_, level) => [
      SHOP.crate,
      x,
      z,
      angle,
      'structure',
      level * 1.61,
    ])
  ),
  [COOPER.barrels, 38.2, 12.7, Math.PI / 2, 'structure'],
  [COOPER.barrels, 1.7, 14.6, Math.PI / 2, 'structure'],
  [DECOR.flour, 12.5, 22.5, 0, 'structure'],
  [DECOR.flour, 22.5, 22.5, 0, 'structure'],
  [KIT.table, 7.5, 13, 0, 'structure'],
  [MERCHANT.scales, 6.5, 13, 0, 'path', 2.75],
  [BAKERY.grain, 8.5, 13, 0, 'path', 2.75],
];
const STABLE_FURNISHINGS = [
  ...[0, 10, 20, 30].map((x, index) => [
    BARN.hay,
    x + (index === 3 ? 2.5 : 7.5),
    index === 0 || index === 3 ? 2.5 : 3,
    0,
    'structure',
  ]),
  [INN.blanketChest, 32.5, 18.5, Math.PI, 'structure'],
  [SHOP.crate, 7.5, 18.5, 0, 'structure'],
  [SHOP.crate, 7.5, 18.5, 0, 'structure', 1.61],
  [BAKERY.grain, 22.5, 16.5, 0, 'structure'],
  [BAKERY.grain, 22.5, 18.8, 0, 'structure'],
  [BARN.straw, 27.5, 18.3, 0, 'structure'],
  [BARN.hay, 2.5, 17.5, 0, 'structure'],
];

export function hearthfoldPlayableCompactPlacements(map, spec, { richDecor = false } = {}) {
  const version = spec?.appearance?.kit;
  const layouts = {
    [HEARTHFOLD_FARMHOUSE_VERSION]: { cols: 10, rows: 7, furnishings: FARMHOUSE_FURNISHINGS },
    [HEARTHFOLD_GRANARY_VERSION]: { cols: 8, rows: 5, furnishings: GRANARY_FURNISHINGS },
    [HEARTHFOLD_COTTAGE_VERSION]: {
      cols: 6,
      rows: 5,
      furnishings: [
        [KIT.bed, 5, 5, 0, 'structure'],
        [KIT.hearth, 15, 2.7, 0, 'structure'],
        [KIT.bookshelf, 28.2, 7.5, -Math.PI / 2, 'structure'],
        [INN.blanketChest, 4.5, 19, 0, 'structure'],
        [LOG.table, 22, 14, 0, 'structure'],
        [KIT.chair, 22, 18, Math.PI, 'structure'],
        [KIT.wovenRug, 14, 12, 0, 'path'],
      ],
    },
    [HEARTHFOLD_LOG_HOME_VERSION]: {
      cols: 6,
      rows: 4,
      furnishings: [
        [TOWNHOUSE.bed, 5, 4.5, 0, 'structure'],
        [LOG.stove, 15, 2.7, 0, 'structure'],
        [SHOP.shelves, 28.2, 8, -Math.PI / 2, 'structure'],
        [LOG.table, 23, 12, 0, 'structure'],
        [KIT.chair, 23, 16, Math.PI, 'structure'],
        [KIT.wovenRug, 15, 10, 0, 'path'],
      ],
    },
    [HEARTHFOLD_COOPER_VERSION]: {
      cols: 7,
      rows: 5,
      furnishings: [
        [COOPER.bench, 6.5, 4.5, 0, 'structure'],
        [COOPER.horse, 18, 5.5, 0, 'structure'],
        [COOPER.barrels, 27.5, 7.5, 0, 'structure'],
        [SHOP.barrel, 31, 16, 0, 'structure'],
        [SHOP.crate, 5, 18, 0, 'structure'],
        [CARPENTER.rack, 34, 10, -Math.PI / 2, 'path', 4.2],
      ],
    },
    [HEARTHFOLD_HERBALIST_VERSION]: {
      cols: 7,
      rows: 5,
      furnishings: [
        [HERBALIST.distiller, 5.5, 5, 0, 'structure'],
        [HERBALIST.dryingRack, 11, 1.1, 0, 'path', 9],
        [LOG.stove, 17.5, 2.7, 0, 'structure'],
        [SHOP.shelves, 33.2, 11, -Math.PI / 2, 'structure'],
        [SHOP.crate, 5, 20, 0, 'structure'],
        [BAKERY.grain, 10, 20, 0, 'structure'],
        [LOG.table, 24, 15, 0, 'structure'],
        [KIT.chair, 24, 19, Math.PI, 'structure'],
        [KIT.wovenRug, 17, 12, 0, 'path'],
      ],
    },
    [HEARTHFOLD_TAILOR_VERSION]: {
      cols: 8,
      rows: 5,
      furnishings: [
        [TAILOR.table, 8, 5.5, 0, 'structure'],
        [WEAVER.yarn, 15, 4, 0, 'structure'],
        [TAILOR.cloth, 32.5, 2.5, 0, 'structure'],
        [TOWNHOUSE.wardrobe, 38, 13, -Math.PI / 2, 'structure'],
        [SHOP.counter, 25, 10, 0, 'structure'],
        [KIT.chair, 22.5, 5.5, 0, 'structure'],
        [KIT.wovenRug, 14, 16, 0, 'path'],
      ],
    },
    [HEARTHFOLD_HEALER_VERSION]: {
      cols: 7,
      rows: 6,
      furnishings: [
        [KIT.bed, 5, 5.5, 0, 'structure'],
        [INN.nightstand, 8.5, 3.5, 0, 'structure'],
        [KIT.bed, 4.8, 18, Math.PI / 2, 'structure'],
        [HEALER.cabinet, 33, 7, -Math.PI / 2, 'structure'],
        [HEALER.basin, 29, 14, 0, 'structure'],
        [LOG.table, 17.5, 12.5, 0, 'structure'],
        [KIT.chair, 17.5, 17.5, Math.PI, 'structure'],
        [KIT.wovenRug, 18, 20, 0, 'path'],
      ],
    },
    [HEARTHFOLD_BAKERY_VERSION]: {
      cols: 9,
      rows: 6,
      furnishings: [
        [BAKERY.oven, 10, 3.8, 0, 'structure'],
        [BAKERY.grain, 5, 19, 0, 'structure'],
        [SHOP.counter, 30, 10, 0, 'structure'],
        [BAKERY.bread, 30, 10, 0, 'path', 2.55],
        [SHOP.shelves, 43.2, 8, -Math.PI / 2, 'structure'],
        [SHOP.barrel, 42, 20, 0, 'structure'],
        [SHOP.crate, 38, 24, 0, 'structure'],
        [LOG.table, 16, 14, 0, 'structure'],
        [KIT.chair, 16, 18, Math.PI, 'structure'],
      ],
    },
  };
  const layout = layouts[version];
  if (!layout || map?.grid?.cols !== layout.cols || map.grid.rows !== layout.rows)
    throw new Error('The playable compact building needs its original floor and exterior');
  const richFurnishings = {
    [HEARTHFOLD_FARMHOUSE_VERSION]: FARMHOUSE_FURNISHINGS,
    [HEARTHFOLD_GRANARY_VERSION]: GRANARY_FURNISHINGS,
    [HEARTHFOLD_COTTAGE_VERSION]: [
      [KIT.bed, 5, 20, Math.PI, 'structure'],
      [KIT.hearth, 15, 2.7, 0, 'structure'],
      [KIT.bookshelf, 28.2, 7.5, -Math.PI / 2, 'structure'],
      [INN.blanketChest, 2, 4, Math.PI / 2, 'structure'],
      [LOG.table, 22, 14, 0, 'structure'],
      [KIT.chair, 22, 18, Math.PI, 'structure'],
      [KIT.chair, 18.8, 14, Math.PI / 2, 'structure'],
      [KIT.wovenRug, 14, 12, 0, 'path'],
      [DECOR.bowls, 21.3, 14, 0, 'path', 2.55],
      [DECOR.candles, 23, 14, 0, 'path', 2.55],
      [DECOR.shelf, 2.5, 0.66, 0, 'path', 5],
    ],
    [HEARTHFOLD_LOG_HOME_VERSION]: [
      [TOWNHOUSE.bed, 5, 15.5, Math.PI, 'structure'],
      [LOG.stove, 15, 2.7, 0, 'structure'],
      [SHOP.shelves, 28.2, 8, -Math.PI / 2, 'structure'],
      [LOG.table, 20.5, 12.5, 0, 'structure'],
      [KIT.chair, 17, 11.5, Math.PI / 2, 'structure'],
      [KIT.chair, 23.8, 12.5, -Math.PI / 2, 'structure'],
      [KIT.wovenRug, 15, 10, 0, 'path'],
      [DECOR.bowls, 20, 12.5, 0, 'path', 2.55],
      [DECOR.candles, 21.6, 12.5, 0, 'path', 2.55],
      [DECOR.shelf, 17.5, 19.34, Math.PI, 'path', 5],
    ],
    [HEARTHFOLD_COOPER_VERSION]: [
      [COOPER.bench, 3.5, 14, Math.PI / 2, 'structure'],
      [COOPER.horse, 17.5, 8, 0, 'structure'],
      [COOPER.barrels, 28, 8, 0, 'structure'],
      [COOPER.barrels, 32, 8, -Math.PI / 2, 'structure'],
      [SHOP.barrel, 23.5, 22.5, 0, 'structure'],
      [SHOP.barrel, 27.5, 13, 0, 'structure'],
      [SHOP.crate, 31.5, 23, 0, 'structure'],
      [CARPENTER.lumber, 10.5, 15.5, Math.PI / 2, 'structure'],
      [SHOP.shelves, 2.5, 0.65, 0, 'structure'],
      ...[2.5, 22.5].map((z) => [SHOP.shelves, 34.35, z, -Math.PI / 2, 'structure']),
      [SHOP.shelves, 0.65, 12.5, Math.PI / 2, 'structure'],
      [SHOP.shelves, 0.65, 22.5, Math.PI / 2, 'structure'],
      [SHOP.shelves, 27.5, 24.35, Math.PI, 'structure'],
      [CARPENTER.rack, 34.4, 10, -Math.PI / 2, 'path', 4.2],
      [CARPENTER.rack, 0.6, 14, Math.PI / 2, 'path', 4.2],
    ],
    [HEARTHFOLD_HERBALIST_VERSION]: [
      [HERBALIST.distiller, 4.5, 12.5, 0, 'structure'],
      [LOG.stove, 23.5, 2.7, 0, 'structure'],
      ...[2.5, 12.5, 17.5].map((x) => [SHOP.shelves, x, 0.65, 0, 'structure']),
      [SHOP.shelves, 34.35, 10, -Math.PI / 2, 'structure'],
      [SHOP.shelves, 0.65, 17.5, Math.PI / 2, 'structure'],
      ...[12.5, 17.5, 32.5].map((x) => [HERBALIST.dryingRack, x, 0.85, 0, 'path', 9.25]),
      ...[7.5, 12.5, 22.5].map((z) => [HERBALIST.dryingRack, 34.15, z, -Math.PI / 2, 'path', 9.25]),
      ...[2.5, 17.5, 22.5].map((z) => [HERBALIST.dryingRack, 0.85, z, Math.PI / 2, 'path', 9.25]),
      ...[12.5, 22.5, 27.5].map((x) => [HERBALIST.dryingRack, x, 24.15, Math.PI, 'path', 9.25]),
      [DECOR.plant, 2.5, 0.85, 0, 'path', 9.75],
      [DECOR.spices, 3, 20, 0, 'structure'],
      [DECOR.spices, 31.5, 22.5, 0, 'structure'],
      [SHOP.crate, 22.5, 23, 0, 'structure'],
      [SHOP.crate, 27.5, 23, 0, 'structure'],
      [KIT.table, 12.5, 12.5, 0, 'structure'],
      [KIT.table, 22.5, 12.5, 0, 'structure'],
      [DECOR.potions, 12.5, 12.5, 0, 'path', 2.75],
      [DECOR.jars, 22.5, 12, 0, 'path', 2.75],
      [DECOR.bowls, 22.5, 13.1, 0, 'path', 2.75],
    ],
    [HEARTHFOLD_TAILOR_VERSION]: [
      [TAILOR.table, 10.5, 12.5, 0, 'structure'],
      [WEAVER.yarn, 9, 12.5, 0, 'path', 2.94],
      [DECOR.jars, 12, 12.5, 0, 'path', 2.92],
      ...[12.5, 17.5, 22.5, 27.5, 32.5].map((x) => [SHOP.shelves, x, 0.65, 0, 'structure']),
      ...[2.5, 22.5].map((z) => [SHOP.shelves, 0.65, z, Math.PI / 2, 'structure']),
      [SHOP.shelves, 39.35, 12.5, -Math.PI / 2, 'structure'],
      [TAILOR.cloth, 3.5, 3.6, 0, 'structure'],
      [TAILOR.cloth, 35, 23.5, 0, 'structure'],
      [TAILOR.cloth, 3.5, 22.5, 0, 'structure'],
      [TAILOR.cloth, 12.5, 23.4, 0, 'structure'],
      [WEAVER.yarn, 7.5, 22.5, 0, 'structure'],
      [WEAVER.yarn, 17.5, 3, 0, 'structure'],
      [TOWNHOUSE.wardrobe, 38.8, 7.5, -Math.PI / 2, 'structure'],
      [SHOP.counter, 31.5, 12.5, 0, 'structure'],
      [WEAVER.yarn, 30, 12.5, 0, 'path', 2.57],
      [MERCHANT.scales, 33, 12.5, 0, 'path', 2.57],
      [KIT.chair, 10.5, 16, Math.PI, 'structure'],
      [DECOR.warpingBoard, 7.5, 24.34, Math.PI, 'path', 4.2],
      [DECOR.shears, 12.5, 24.97, Math.PI, 'path', 5],
    ],
    [HEARTHFOLD_HEALER_VERSION]: [
      ...[10.5, 14.4, 18.3].map((x) => [KIT.bed, x, 4.1, 0, 'structure']),
      [KIT.bed, 22.5, 25.9, Math.PI, 'structure'],
      [KIT.bed, 4.1, 22.5, Math.PI / 2, 'structure'],
      [KIT.bed, 30.9, 12.5, -Math.PI / 2, 'structure'],
      [HEALER.cabinet, 33.8, 6, -Math.PI / 2, 'structure'],
      [HEALER.basin, 2, 17.5, Math.PI / 2, 'structure'],
      [DECOR.shelf, 0.66, 14, Math.PI / 2, 'path', 5],
      [HEALER.cabinet, 22.5, 0.9, 0, 'structure'],
      ...[2.5, 32.5].map((x) => [HEALER.cabinet, x, 29.1, Math.PI, 'structure']),
      [INN.blanketChest, 33.1, 17.5, 0, 'structure'],
      [KIT.table, 17.5, 12.5, 0, 'structure'],
      [DECOR.potions, 16.5, 11.9, 0, 'path', 2.75],
      [DECOR.bowls, 18.5, 11.9, 0, 'path', 2.75],
      [DECOR.jars, 17.5, 13.2, 0, 'path', 2.75],
    ],
    [HEARTHFOLD_BAKERY_VERSION]: [
      [BAKERY.oven, 22.5, 3.8, 0, 'structure'],
      [DECOR.flour, 1.9, 12.5, 0, 'structure'],
      [DECOR.flour, 1.9, 17.5, 0.4, 'structure'],
      [DECOR.flour, 1.9, 22.5, -0.4, 'structure'],
      ...[1.9, 4.4].map((x) => [DECOR.flour, x, 26.5, 0, 'structure']),
      ...[12.5, 15, 17.5].map((x) => [BAKERY.grain, x, 3, 0, 'structure']),
      ...[2.5, 12.5, 17.5, 32.5, 42.5].map((x) => [SHOP.shelves, x, 0.65, 0, 'structure']),
      ...[7.5, 12.5].map((z) => [SHOP.shelves, 44.35, z, -Math.PI / 2, 'structure']),
      ...[2.5, 12.5, 22.5, 32.5, 37.5, 42.5].map((x) => [
        SHOP.shelves,
        x,
        29.35,
        Math.PI,
        'structure',
      ]),
      [KIT.table, 12.5, 12.5, 0, 'structure'],
      [KIT.table, 22.5, 12.5, 0, 'structure'],
      [DECOR.bread, 12.5, 12.5, 0, 'path', 2.75],
      [BAKERY.grain, 21.5, 12.5, 0, 'path', 2.75],
      [DECOR.bowls, 23.5, 12.5, 0, 'path', 2.75],
      [TAVERN.stool, 12.5, 16, Math.PI, 'structure'],
      [SHOP.counter, 35, 17.5, 0, 'structure'],
      [BAKERY.bread, 34, 17.5, 0, 'path', 2.55],
      [DECOR.bread, 37, 17.5, 0, 'path', 2.55],
      [SHOP.barrel, 42, 16, 0, 'structure'],
      [SHOP.crate, 7.5, 27, 0, 'structure'],
    ],
  };
  const placements = [];
  for (let x = 0; x < layout.cols; x++)
    for (let z = 0; z < layout.rows; z++) {
      const floor = authoredPlacement(
        map,
        KIT.floor,
        { x: x * 5, y: -0.03, z: (layout.rows - z) * 5 },
        0,
        'path'
      );
      for (const axis of ['x', 'y', 'z']) floor.persistedScale[axis] *= 0.75;
      placements.push(floor);
    }
  const furnishings = richDecor ? richFurnishings[version] : layout.furnishings;
  for (const [modelKey, x, z, angle, type, y = 0] of furnishings)
    placements.push(authoredPlacement(map, modelKey, { x, y, z }, angle, type));
  addProjectedInteriorWindows(placements, map, spec, layout.cols * 5, layout.rows * 5);
  if (version === HEARTHFOLD_FARMHOUSE_VERSION)
    for (const pane of placements.filter(
      (placement) =>
        placement.modelKey === HEARTHFOLD_INTERIOR_WINDOW && placement.angleRadians === Math.PI / 2
    )) {
      pane.gridY = 3;
      pane.gridOffsetY = 0;
    }
  if (version === HEARTHFOLD_TAILOR_VERSION) applyHearthfoldTailorClothPalettes(placements);
  return applyHearthfoldShelfFinishes(placements, map, version);
}

export function hearthfoldPlayableResidencePlacements(
  map,
  spec,
  floor,
  flight,
  { richDecor = false } = {}
) {
  const layouts = {
    [HEARTHFOLD_TOWNHOUSE_VERSION]: {
      cols: 9,
      rows: 6,
      furnishings: [
        [
          [KIT.hearth, 28, 2.7, 0, 'structure'],
          [TOWNHOUSE.bench, 38, 27, Math.PI, 'structure'],
          [SHOP.shelves, 43.2, 9, -Math.PI / 2, 'structure'],
          [LOG.table, 30, 16, 0, 'structure'],
          [KIT.chair, 26.5, 16, Math.PI / 2, 'structure'],
          [KIT.chair, 33.5, 16, -Math.PI / 2, 'structure'],
          [KIT.wovenRug, 30, 23, 0, 'path'],
        ],
        [
          [TOWNHOUSE.bed, 25, 5, 0, 'structure'],
          [INN.nightstand, 29, 3.5, 0, 'structure'],
          [TOWNHOUSE.desk, 43, 9, -Math.PI / 2, 'structure'],
          [INN.paddedChair, 37.5, 9, Math.PI / 2, 'structure'],
          [TOWNHOUSE.wardrobe, 42.5, 27.5, Math.PI, 'structure'],
          [INN.blanketChest, 27, 27, Math.PI, 'structure'],
          [KIT.wovenRug, 29, 18, 0, 'path'],
        ],
      ],
    },
    [HEARTHFOLD_WEAVER_VERSION]: {
      cols: 9,
      rows: 6,
      furnishings: [
        [
          [WEAVER.loom, 26, 5.5, 0, 'structure'],
          [SHOP.counter, 38, 12, 0, 'structure'],
          [TAILOR.cloth, 38, 23, 0, 'structure'],
          [WEAVER.yarn, 29, 22, 0, 'structure'],
          [KIT.chair, 21, 7, Math.PI, 'structure'],
          [KIT.wovenRug, 29, 15, 0, 'path'],
        ],
        [
          [TOWNHOUSE.bed, 25, 5, 0, 'structure'],
          [INN.nightstand, 29, 3.5, 0, 'structure'],
          [WEAVER.wheel, 36, 12, 0, 'structure'],
          [TOWNHOUSE.wardrobe, 42.5, 27.5, Math.PI, 'structure'],
          [INN.blanketChest, 27, 27, Math.PI, 'structure'],
          [KIT.wovenRug, 29, 18, 0, 'path'],
        ],
      ],
    },
    [HEARTHFOLD_MERCHANT_VERSION]: {
      cols: 11,
      rows: 7,
      furnishings: [
        [
          [SHOP.counter, 37, 8, 0, 'structure'],
          [MERCHANT.scales, 37, 8, 0, 'path', 2.55],
          [SHOP.shelves, 53.2, 12, -Math.PI / 2, 'structure'],
          [MERCHANT.apples, 27, 4, 0, 'structure'],
          [SHOP.barrel, 52.5, 27.5, 0, 'structure'],
          [SHOP.crate, 43, 27, 0, 'structure'],
          [LOG.table, 32.5, 22.5, 0, 'structure'],
          [KIT.chair, 32.5, 27.5, Math.PI, 'structure'],
          [KIT.wovenRug, 40, 20, 0, 'path'],
        ],
        [
          [TOWNHOUSE.bed, 25, 5, 0, 'structure'],
          [INN.nightstand, 29, 3.5, 0, 'structure'],
          [KIT.bed, 37, 5, 0, 'structure'],
          [TOWNHOUSE.desk, 53, 9, -Math.PI / 2, 'structure'],
          [INN.paddedChair, 47.5, 9, Math.PI / 2, 'structure'],
          [TOWNHOUSE.wardrobe, 52.5, 32.5, Math.PI, 'structure'],
          [INN.blanketChest, 27, 32, Math.PI, 'structure'],
          [KIT.wovenRug, 34, 20, 0, 'path'],
        ],
      ],
    },
  };
  const layout = layouts[spec?.appearance?.kit];
  const opening = flight?.upperOpening;
  if (
    !layout ||
    ![0, 1].includes(floor) ||
    map?.grid?.cols !== layout.cols ||
    map.grid.rows !== layout.rows ||
    !flight?.lowerPath?.[1] ||
    !['x', 'z'].every((axis) => Number.isFinite(flight.lowerPath[1][axis])) ||
    !Number.isInteger(flight.turns) ||
    !opening ||
    !['min', 'max'].every((side) =>
      ['x', 'z'].every((axis) => Number.isFinite(opening[side]?.[axis]))
    ) ||
    opening.min.x < 0 ||
    opening.min.z < 0 ||
    opening.max.x > layout.cols * 5 ||
    opening.max.z > layout.rows * 5 ||
    opening.min.x >= opening.max.x ||
    opening.min.z >= opening.max.z
  )
    throw new Error('The playable residence needs its original floor and staircase');
  const richFurnishings = {
    [HEARTHFOLD_TOWNHOUSE_VERSION]: [
      [
        [KIT.hearth, 28, 2.7, 0, 'structure'],
        [TOWNHOUSE.bench, 38, 28.45, Math.PI, 'structure'],
        [SHOP.shelves, 43.8, 9, -Math.PI / 2, 'structure'],
        [DECOR.sofa, 2.1, 22.5, Math.PI / 2, 'structure'],
        [LOG.table, 30, 16, 0, 'structure'],
        [KIT.chair, 26.5, 16, Math.PI / 2, 'structure'],
        [KIT.chair, 33.5, 16, -Math.PI / 2, 'structure'],
        [DECOR.bowls, 30, 16, 0, 'path', 2.55],
        [DECOR.candles, 30.8, 16, 0, 'path', 2.55],
        [KIT.wovenRug, 30, 23, 0, 'path'],
        [KIT.table, 25, 7.5, 0, 'structure'],
        [DECOR.bread, 25, 7.5, 0, 'path', 2.75],
        [SHOP.shelves, 2.5, 0.65, 0, 'structure'],
        [LOG.table, 7.5, 22.5, 0, 'structure'],
        [TAVERN.mugs, 7.5, 22.5, 0, 'path', 2.55],
        [INN.blanketChest, 7.5, 28.3, Math.PI, 'structure'],
      ],
      [
        ...layouts[HEARTHFOLD_TOWNHOUSE_VERSION].furnishings[1].map((item) =>
          item[0] === INN.blanketChest ? [INN.blanketChest, 21.5, 28.2, Math.PI, 'structure'] : item
        ),
        [DECOR.candles, 29, 3.5, 0, 'path', 2.08],
        [KIT.bed, 7.5, 23.5, 0, 'structure'],
        [INN.nightstand, 3, 23.5, 0, 'structure'],
        [DECOR.candles, 3, 23.5, 0, 'path', 2.08],
        [KIT.bookshelf, 2.5, 0.75, 0, 'structure'],
        [DECOR.candles, 43, 9, 0, 'path', 2.59],
      ],
    ],
    [HEARTHFOLD_WEAVER_VERSION]: [
      [
        [WEAVER.loom, 26, 5.5, 0, 'structure'],
        [WEAVER.loom, 26, 16, 0, 'structure'],
        [KIT.chair, 26, 11.2, Math.PI, 'structure'],
        [KIT.chair, 26, 22, Math.PI, 'structure'],
        [WEAVER.wheel, 32.5, 7.5, 0, 'structure'],
        [SHOP.counter, 31.5, 22.5, 0, 'structure'],
        [WEAVER.yarn, 30, 22.5, 0, 'path', 2.57],
        [MERCHANT.scales, 33, 22.5, 0, 'path', 2.57],
        ...[2.5, 17.5, 22.5, 32.5, 42.5].map((x) => [SHOP.shelves, x, 0.65, 0, 'structure']),
        ...[7.5, 12.5].map((z) => [SHOP.shelves, 44.35, z, -Math.PI / 2, 'structure']),
        ...[12.5, 17.5].map((z) => [SHOP.shelves, 0.65, z, Math.PI / 2, 'structure']),
        [TAILOR.cloth, 42.8, 17, -Math.PI / 2, 'structure'],
        [TAILOR.cloth, 42.8, 27.5, -Math.PI / 2, 'structure'],
        [TAILOR.cloth, 2.5, 3.6, 0, 'structure'],
        [TAILOR.cloth, 3, 17.5, Math.PI / 2, 'structure'],
        ...[2.5, 7.5].map((x) => [TAILOR.cloth, x, 28.3, 0, 'structure']),
        ...[
          [2.5, 12.5],
          [2.5, 22.5],
          [18, 3],
          [21.5, 3],
          [32.5, 3],
          [42, 12.5],
        ].map(([x, z]) => [WEAVER.yarn, x, z, 0, 'structure']),
        [DECOR.warpingBoard, 0.66, 22.5, Math.PI / 2, 'path', 4.2],
        [KIT.wovenRug, 29, 15, 0, 'path'],
      ],
      [
        ...layouts[HEARTHFOLD_WEAVER_VERSION].furnishings[1].map((item) =>
          item[0] === INN.blanketChest
            ? [INN.blanketChest, 21.5, 28.2, Math.PI, 'structure']
            : item[0] === WEAVER.wheel
              ? [WEAVER.wheel, 32.5, 12.5, 0, 'structure']
              : item
        ),
        [DECOR.candles, 29, 3.5, 0, 'path', 2.08],
        ...[2.5, 32.5, 42.5].map((x) => [SHOP.shelves, x, 0.65, 0, 'structure']),
        [SHOP.shelves, 7.5, 29.35, Math.PI, 'structure'],
        ...[7.5, 12.5, 17.5].map((z) => [SHOP.shelves, 44.35, z, -Math.PI / 2, 'structure']),
        [SHOP.shelves, 17.5, 16.85, Math.PI, 'structure'],
        [SHOP.shelves, 17.5, 18.15, 0, 'structure'],
        [TAILOR.cloth, 2.5, 3.6, 0, 'structure'],
        [TAILOR.cloth, 2.5, 12.5, Math.PI / 2, 'structure'],
        ...[32.5, 37.5].map((x) => [TAILOR.cloth, x, 28.3, 0, 'structure']),
        ...[
          [2.5, 17.5],
          [29, 9],
          [32.5, 15.5],
        ].map(([x, z]) => [WEAVER.yarn, x, z, 0, 'structure']),
        [KIT.table, 22.5, 12.5, 0, 'structure'],
        [WEAVER.yarn, 21.5, 12.5, 0, 'path', 2.75],
        [DECOR.jars, 23.5, 12.5, 0, 'path', 2.75],
        [KIT.table, 27.5, 16.5, 0, 'structure'],
        [KIT.chair, 24, 16.5, Math.PI / 2, 'structure'],
        [WEAVER.yarn, 26.5, 16.5, 0, 'path', 2.75],
        [DECOR.jars, 28.5, 16.5, 0, 'path', 2.75],
        [DECOR.sofa, 1.47, 22.5, Math.PI / 2, 'structure'],
        [LOG.table, 7.5, 22.5, 0, 'structure'],
        [TAVERN.mugs, 7.5, 21.9, 0, 'path', 2.55],
        [DECOR.bowls, 7.5, 23.3, 0, 'path', 2.55],
        [DECOR.warpingBoard, 0.66, 12.5, Math.PI / 2, 'path', 4.2],
      ],
    ],
    [HEARTHFOLD_MERCHANT_VERSION]: [
      [
        [SHOP.counter, 42.5, 33.5, 0, 'structure'],
        [MERCHANT.scales, 41.5, 33.5, 0, 'path', 2.55],
        [DECOR.jars, 44.5, 33.5, 0, 'path', 2.55],
        ...[2.5, 17.5, 22.5, 27.5, 32.5, 37.5, 42.5, 52.5].map((x) => [
          SHOP.shelves,
          x,
          0.65,
          0,
          'structure',
        ]),
        ...[2.5, 7.5, 12.5, 17.5].map((z) => [SHOP.shelves, 54.35, z, -Math.PI / 2, 'structure']),
        ...[17.5, 22.5].map((z) => [SHOP.shelves, 0.65, z, Math.PI / 2, 'structure']),
        ...[7.5, 12.5, 22.5, 32.5].map((x) => [SHOP.shelves, x, 34.35, Math.PI, 'structure']),
        ...[22.5, 32.5].flatMap((x) =>
          [7.5, 12.5, 17.5, 22.5].flatMap((z) => [
            [SHOP.shelves, x - 0.6, z, -Math.PI / 2, 'structure'],
            [SHOP.shelves, x + 0.6, z, Math.PI / 2, 'structure'],
          ])
        ),
        [MERCHANT.apples, 1.1, 7.5, 0, 'structure'],
        [DECOR.pears, 47.5, 34.2, 0, 'structure'],
        [COOPER.barrels, 53.1, 32.5, -Math.PI / 2, 'structure'],
        [SHOP.barrel, 1.5, 27.5, 0, 'structure'],
        [SHOP.crate, 1.6, 33.8, 0, 'structure'],
        [KIT.table, 42.5, 12.5, 0, 'structure'],
        [DECOR.spices, 42.5, 12.5, 0, 'path', 2.75],
        [KIT.table, 42.5, 20, 0, 'structure'],
        [DECOR.grapes, 42.5, 20, 0, 'path', 2.75],
      ],
      [
        ...layouts[HEARTHFOLD_MERCHANT_VERSION].furnishings[1].map((item) =>
          item[0] === INN.blanketChest ? [INN.blanketChest, 20.5, 33.2, Math.PI, 'structure'] : item
        ),
        [DECOR.sofa, 2.1, 27.5, Math.PI / 2, 'structure'],
        [DECOR.candles, 29, 3.5, 0, 'path', 2.4],
      ],
    ],
  };
  const placements = [];
  for (let x = 0; x < layout.cols; x++)
    for (let z = 0; z < layout.rows; z++) {
      const minX = x * 5;
      const maxZ = (layout.rows - z) * 5;
      if (
        floor === 1 &&
        minX < opening.max.x - EPSILON &&
        minX + 5 > opening.min.x + EPSILON &&
        maxZ > opening.min.z + EPSILON &&
        maxZ - 5 < opening.max.z - EPSILON
      )
        continue;
      const tile = authoredPlacement(map, KIT.floor, { x: minX, y: -0.03, z: maxZ }, 0, 'path');
      for (const axis of ['x', 'y', 'z']) tile.persistedScale[axis] *= 0.75;
      placements.push(tile);
    }
  if (floor === 0)
    placements.push(
      authoredPlacement(
        map,
        TOWNHOUSE.stairs,
        { x: flight.lowerPath[1].x, y: 0, z: flight.lowerPath[1].z },
        (-flight.turns * Math.PI) / 2,
        'path'
      )
    );
  const furnishings = richDecor
    ? richFurnishings[spec.appearance.kit][floor]
    : layout.furnishings[floor];
  for (const [modelKey, x, z, angle, type, y = 0] of furnishings)
    placements.push(authoredPlacement(map, modelKey, { x, y, z }, angle, type));
  addProjectedInteriorWindows(placements, map, spec, layout.cols * 5, layout.rows * 5, floor);
  return applyHearthfoldShelfFinishes(placements, map, spec.appearance.kit, floor);
}

export function hearthfoldPlayableInnPlacements(map, floor, flight, { richDecor = false } = {}) {
  const stairOpening = flight?.upperOpening;
  if (
    ![0, 1].includes(floor) ||
    map?.grid?.cols !== 12 ||
    map.grid.rows !== 8 ||
    !Array.isArray(flight?.lowerPath) ||
    !flight.lowerPath[1] ||
    !['x', 'z'].every((axis) => Number.isFinite(flight.lowerPath[1][axis])) ||
    !Number.isInteger(flight.turns) ||
    (floor === 1 &&
      (!stairOpening ||
        !['min', 'max'].every((side) =>
          ['x', 'z'].every((axis) => Number.isFinite(stairOpening[side]?.[axis]))
        ) ||
        stairOpening.min.x < 0 ||
        stairOpening.min.z < 0 ||
        stairOpening.max.x > 60 ||
        stairOpening.max.z > 40 ||
        stairOpening.min.x >= stairOpening.max.x ||
        stairOpening.min.z >= stairOpening.max.z))
  )
    throw new Error('The playable inn needs its original floor and stair opening');
  const tile = feet(2);
  const placements = [];
  for (let x = 0; x < 9; x++)
    for (let z = 0; z < 6; z++) {
      const minX = x * tile;
      const maxZ = 40 - z * tile;
      if (
        floor === 1 &&
        minX < stairOpening.max.x - EPSILON &&
        minX + tile > stairOpening.min.x + EPSILON &&
        maxZ > stairOpening.min.z + EPSILON &&
        maxZ - tile < stairOpening.max.z - EPSILON
      )
        continue;
      placements.push(authoredPlacement(map, KIT.floor, { x: minX, y: -0.04, z: maxZ }, 0, 'path'));
    }
  if (floor === 0)
    placements.push(
      authoredPlacement(
        map,
        TOWNHOUSE.stairs,
        { x: flight.lowerPath[1].x, y: 0, z: flight.lowerPath[1].z },
        flight.turns === 0 ? 0 : (-flight.turns * Math.PI) / 2,
        'path'
      )
    );
  const furnishings =
    floor === 0
      ? [
          ...(richDecor
            ? [
                ...[42.5, 47.5, 52.5].map((x) => [SHOP.shelves, x, 0.65, 0, 'structure']),
                ...[2.5, 22.5].map((z) => [SHOP.shelves, 0.65, z, Math.PI / 2, 'structure']),
                [SHOP.barrel, 58, 12, 0, 'structure'],
                [SHOP.barrel, 1.5, 32.5, 0, 'structure'],
                [SHOP.crate, 1.5, 37.5, 0, 'structure'],
                ...[43.5, 48.5, 53.5].map((x) => [TAVERN.mugs, x, 10.9, 0, 'path', 3.25]),
                ...[46, 51, 56].map((x) => [DECOR.bottles, x, 10.9, 0, 'path', 3.25]),
                ...[
                  [20.5, 5],
                  ...[20.5, 34.5].flatMap((z) => [25.5, 40, 54.5].map((x) => [x, z])),
                ].flatMap(([x, z]) => [
                  [LOG.table, x, z, 0, 'structure'],
                  [KIT.chair, x - 3.2, z, Math.PI / 2, 'structure'],
                  [KIT.chair, x + 3.2, z, -Math.PI / 2, 'structure'],
                  [KIT.chair, x, z - 3.2, 0, 'structure'],
                  [KIT.chair, x, z + 3.2, Math.PI, 'structure'],
                  [TAVERN.mugs, x - 0.65, z, 0, 'path', 2.55],
                  [DECOR.candles, x + 0.65, z, 0, 'path', 2.55],
                ]),
              ]
            : [
                [SHOP.counter, 48, 6, 0, 'structure'],
                [TAVERN.mugs, 48, 6, 0, 'path', 2.55],
                [SHOP.barrel, 56, 5, 0, 'structure'],
                [SHOP.shelves, 59.2, 12, -Math.PI / 2, 'structure'],
              ]),
          [KIT.hearth, 30, richDecor ? 2.08 : 3.2, 0, 'structure'],
          [TAVERN.stool, richDecor ? 43.5 : 43, richDecor ? 13.7 : 10, 0, 'structure'],
          [TAVERN.stool, richDecor ? 48.5 : 48, richDecor ? 13.7 : 10, 0, 'structure'],
          [TAVERN.stool, richDecor ? 53.5 : 53, richDecor ? 13.7 : 10, 0, 'structure'],
          ...(richDecor
            ? []
            : [
                [LOG.table, 27.5, 22.5, 0, 'structure'],
                [KIT.chair, 27.5, 19, Math.PI, 'structure'],
                [KIT.chair, 31, 22.5, -Math.PI / 2, 'structure'],
                [LOG.table, 42.5, 22.5, 0, 'structure'],
                [KIT.chair, 39, 22.5, Math.PI / 2, 'structure'],
                [KIT.chair, 46, 22.5, -Math.PI / 2, 'structure'],
                [LOG.table, 35, 32, 0, 'structure'],
                [KIT.chair, 31.5, 32, Math.PI / 2, 'structure'],
                [KIT.chair, 38.5, 32, -Math.PI / 2, 'structure'],
              ]),
          [TAVERN.chandelier, 35, 20, 0, 'path', 9],
          [HEARTHFOLD_INTERIOR_WINDOW, 5, 0, 0, 'path', 2.5],
          [HEARTHFOLD_INTERIOR_WINDOW, 55, 0, 0, 'path', 2.5],
          [HEARTHFOLD_INTERIOR_WINDOW, 25, 40, Math.PI, 'path', 2.5],
          [HEARTHFOLD_INTERIOR_WINDOW, 60, 30, -Math.PI / 2, 'path', 2.5],
          [HEARTHFOLD_INTERIOR_WINDOW, 0, 10, Math.PI / 2, 'path', 2.5],
        ]
      : [
          [KIT.bed, 22.7, 4.2, 0, 'structure'],
          [
            INN.nightstand,
            richDecor ? 31.5 : 25.9,
            richDecor ? 7.5 : 2.4,
            richDecor ? -Math.PI / 2 : 0,
            'structure',
          ],
          [TOWNHOUSE.wardrobe, 32.4, 2, 0, 'structure'],
          [TOWNHOUSE.bed, 39.6, 4.3, 0, 'structure'],
          [INN.nightstand, richDecor ? 43.5 : 35.9, richDecor ? 8.5 : 2.4, 0, 'structure'],
          [INN.nightstand, 43.5, 2.4, 0, 'structure'],
          [TOWNHOUSE.wardrobe, richDecor ? 47.5 : 50.5, 2, 0, 'structure'],
          [TOWNHOUSE.desk, 57.8, richDecor ? 12.5 : 4.5, -Math.PI / 2, 'structure'],
          [INN.paddedChair, 54, richDecor ? 12.5 : 5, Math.PI / 2, 'structure'],
          [INN.bunkBed, 22.5, 35.8, Math.PI, 'structure'],
          [INN.blanketChest, richDecor ? 32 : 27, 37.5, Math.PI, 'structure'],
          [INN.paddedChair, 37, 36.5, -Math.PI / 2, 'structure'],
          [
            KIT.bed,
            richDecor ? 42.5 : 43,
            richDecor ? 29.1 : 35.8,
            richDecor ? 0 : Math.PI,
            'structure',
          ],
          [
            KIT.bed,
            richDecor ? 47.5 : 49,
            richDecor ? 29.1 : 35.8,
            richDecor ? 0 : Math.PI,
            'structure',
          ],
          [
            INN.nightstand,
            richDecor ? 45 : 46,
            richDecor ? 26.4 : 38,
            richDecor ? 0 : Math.PI,
            'structure',
          ],
          [TOWNHOUSE.wardrobe, 57.5, 37.5, Math.PI, 'structure'],
          ...(richDecor
            ? [
                [DECOR.candles, 31.5, 7.5, 0, 'path', 2.08],
                [DECOR.candles, 43.5, 8.5, 0, 'path', 2.08],
                [DECOR.candles, 45, 26.4, 0, 'path', 2.08],
                [DECOR.sofa, 1.47, 32.5, Math.PI / 2, 'structure'],
                [LOG.table, 7.5, 32.5, 0, 'structure'],
                [INN.paddedChair, 7.5, 28.5, 0, 'structure'],
                [INN.paddedChair, 7.5, 36.5, Math.PI, 'structure'],
                [KIT.bookshelf, 0.75, 22.5, Math.PI / 2, 'structure'],
                [TAVERN.mugs, 6.85, 32.5, 0, 'path', 2.55],
                [DECOR.candles, 8.15, 32.5, 0, 'path', 2.55],
              ]
            : []),
          [HEARTHFOLD_INTERIOR_WINDOW, 5, 0, 0, 'path', 2.5],
          [HEARTHFOLD_INTERIOR_WINDOW, 25, 0, 0, 'path', 2.5],
          [HEARTHFOLD_INTERIOR_WINDOW, 55, 0, 0, 'path', 2.5],
          [HEARTHFOLD_INTERIOR_WINDOW, 25, 40, Math.PI, 'path', 2.5],
          [HEARTHFOLD_INTERIOR_WINDOW, 45, 40, Math.PI, 'path', 2.5],
          [HEARTHFOLD_INTERIOR_WINDOW, 60, 32.5, -Math.PI / 2, 'path', 2.5],
          [HEARTHFOLD_INTERIOR_WINDOW, 0, 7.5, Math.PI / 2, 'path', 2.5],
        ];
  for (const [modelKey, x, z, angle, type, y = 0] of furnishings)
    placements.push(authoredPlacement(map, modelKey, { x, y, z }, angle, type));
  if (floor === 1)
    for (const [x, z] of [
      [27.5, 15],
      [47.5, 15],
      [32.5, 25],
      [52.5, 25],
    ]) {
      placements.push(authoredPlacement(map, INN.doorFrame, { x, y: 0, z }, 0, 'path'));
    }
  return applyHearthfoldShelfFinishes(placements, map, HEARTHFOLD_INN_VERSION, floor);
}

export function hearthfoldBuildingPlacements(spec, map, { interior = false } = {}) {
  return hearthfoldBuildingModules(spec, { interior }).map((part) =>
    authoredPlacement(
      map,
      part.modelKey,
      buildingLocalToFeet(spec, part.positionFeet),
      part.angleRadians - spec.angleRadians,
      'path'
    )
  );
}

export function hearthfoldCottagePlacements(spec, map, options) {
  if (!isHearthfoldCottage(spec)) throw new Error('Choose a Hearthfold cottage');
  return hearthfoldBuildingPlacements(spec, map, options);
}

export function hearthfoldBuildingYardFurniture(spec, map) {
  if (getHearthfoldVillageSupport(spec)) return hearthfoldVillageYardFurniture(spec, map);
  if (!isHearthfoldBuilding(spec)) throw new Error('Choose a Hearthfold building');
  const yards =
    {
      [HEARTHFOLD_FARMHOUSE_VERSION]: [
        [SHOP.crate, -18.5, -spec.baseFeet, 6.5, 0],
        [SHOP.crate, -18.5, 1.61 - spec.baseFeet, 6.5, 0],
        [BARN.wheat, -18.65, -spec.baseFeet, 3.1, 0],
      ],
      [HEARTHFOLD_GRANARY_VERSION]: [
        [SHOP.barrel, -22, -spec.baseFeet, 0, 0],
        [SHOP.crate, -22, -spec.baseFeet, 5, 0],
        [BAKERY.grain, -24.5, -spec.baseFeet, 5, 0],
      ],
      [HEARTHFOLD_STABLE_VERSION]: [
        [SMITHY.quench, 1, -spec.baseFeet, spec.widthFeet / 2 + 6, 0],
        [SMITHY.quench, 10, -spec.baseFeet, spec.widthFeet / 2 + 6, 0],
      ],
      [HEARTHFOLD_BAKERY_VERSION]: [[BAKERY.sign, feet(1.7), feet(3.05), feet(3.15), 0]],
      [HEARTHFOLD_CARPENTER_VERSION]: [
        [CARPENTER.lumber, feet(-5.55), -spec.baseFeet, feet(-0.2), 0],
      ],
      [HEARTHFOLD_COOPER_VERSION]: [[COOPER.barrels, feet(-4), -spec.baseFeet, feet(-0.2), 0]],
      [HEARTHFOLD_WEAVER_VERSION]: [
        [WEAVER.clothesline, feet(7.5), -spec.baseFeet, 0, Math.PI / 2],
      ],
      [HEARTHFOLD_TAILOR_VERSION]: [[TAILOR.cloth, feet(-5.3), -spec.baseFeet, 0, 0]],
      [HEARTHFOLD_HERBALIST_VERSION]: [
        [HERBALIST.sign, feet(-1.7), feet(3.05), feet(2.15), 0],
        [HERBALIST.lavender, feet(-4), -spec.baseFeet, feet(-0.6), 0, 'path'],
        [HERBALIST.lavender, feet(-4), -spec.baseFeet, feet(0.9), 0, 'path'],
      ],
      [HEARTHFOLD_HEALER_VERSION]: [
        [HERBALIST.lavender, feet(4), -spec.baseFeet, feet(-0.5), 0, 'path'],
      ],
      [HEARTHFOLD_TAVERN_VERSION]: [[COOPER.barrels, feet(2.4), -spec.baseFeet, feet(2.2), 0]],
    }[spec.appearance.kit] ?? [];
  return yards.map(([modelKey, x, y, z, angle, type = 'structure']) =>
    authoredPlacement(
      map,
      modelKey,
      buildingLocalToFeet(spec, { x, y, z }),
      angle - spec.angleRadians,
      type
    )
  );
}

function furnitureFor(version, map, { richDecor = false } = {}) {
  const profile = PROFILES[version];
  if (
    !profile ||
    !map.building ||
    !Number.isInteger(map.building.floor) ||
    map.building.floor < 0 ||
    map.building.floor >= (profile.storeys ?? 1)
  )
    throw new Error('Hearthfold furnishings require a supported building floor');
  const { offsetX, offsetZ } = map.building;
  const furnishings = {
    [HEARTHFOLD_FARMHOUSE_VERSION]: [
      [TOWNHOUSE.bed, 5, 5, 0, 'structure'],
      [INN.bunkBed, 15, 5, 0, 'structure'],
      [INN.bunkBed, 25, 5, 0, 'structure'],
      [KIT.table, 16, 15, 0, 'structure'],
      [KIT.hearth, 29, 17.3, 0, 'structure'],
      [SHOP.shelves, 31.8, 10, -Math.PI / 2, 'structure'],
    ],
    [HEARTHFOLD_STABLE_VERSION]: STABLE_FURNISHINGS,
    [HEARTHFOLD_GRANARY_VERSION]: [
      ...[7.5, 12.5, 17.5, 22.5].map((x) => [BAKERY.grain, x, 2, 0, 'structure']),
      [SHOP.crate, 3, 9, 0, 'structure'],
      [SHOP.crate, 22, 9, 0, 'structure'],
      [SHOP.barrel, 8, 10, 0, 'structure'],
      [KIT.table, 15, 8, 0, 'structure'],
    ],
    [HEARTHFOLD_COTTAGE_VERSION]: [
      [KIT.bed, 3, 4.7, 0, 'structure'],
      [KIT.bookshelf, 17, 2, 0, 'structure'],
      [KIT.hearth, 10, 3.15, 0, 'structure'],
      [KIT.table, 15.7, 8, 0, 'structure'],
      [KIT.chair, 16.6, 11, Math.PI, 'structure'],
      [KIT.wovenRug, 7.5, 12.5, 0, 'path'],
    ],
    [HEARTHFOLD_LOG_HOME_VERSION]: [
      [KIT.bed, 3.5, 5, 0, 'structure'],
      [LOG.stove, 16.5, 3, 0, 'structure'],
      [LOG.table, 15.5, 8, 0, 'structure'],
      [KIT.chair, 18.2, 10.2, Math.PI, 'structure'],
    ],
    [HEARTHFOLD_VILLAGE_SHOP_VERSION]: [
      [SHOP.counter, 15, 7.5, 0, 'structure'],
      [SHOP.shelves, 21.8, 2, 0, 'structure'],
      [SHOP.crate, 3.5, 2.5, 0, 'structure'],
      [SHOP.barrel, 7, 2.5, 0, 'structure'],
      [KIT.chair, 18, 4.5, Math.PI, 'structure'],
    ],
    [HEARTHFOLD_TOWNHOUSE_VERSION]:
      map.building.floor === 0
        ? [
            [KIT.hearth, 40 / 3, 3.15, 0, 'structure'],
            [TOWNHOUSE.bench, 4.5, 6, 0, 'structure'],
            [LOG.table, 9, 10, 0, 'structure'],
            [KIT.chair, 11.5, 13.5, Math.PI, 'structure'],
          ]
        : [
            [TOWNHOUSE.bed, 5, 5.5, 0, 'structure'],
            [TOWNHOUSE.desk, 13, 5, 0, 'structure'],
            [TOWNHOUSE.wardrobe, 16, 17, Math.PI, 'structure'],
            [KIT.chair, 13, 8, Math.PI, 'structure'],
          ],
    [HEARTHFOLD_SMITHY_VERSION]: [],
    [HEARTHFOLD_BAKERY_VERSION]: [
      [BAKERY.oven, 40 / 3, 3.5, 0, 'structure'],
      [SHOP.counter, 20, 12.5, 0, 'structure'],
      [BAKERY.bread, 20, 12.5, 0, 'path', 2.55],
      [SHOP.shelves, 22.5, 3, 0, 'structure'],
      [BAKERY.grain, 4, 3.5, 0, 'structure'],
    ],
    [HEARTHFOLD_CARPENTER_VERSION]: [
      [CARPENTER.workbench, 5, 4, 0, 'structure'],
      [CARPENTER.sawhorse, 22, 4, 0, 'structure'],
      [CARPENTER.rack, 5, 1, 0, 'path', 4.2],
    ],
    [HEARTHFOLD_COOPER_VERSION]: [
      [COOPER.bench, 5, 4, 0, 'structure'],
      [COOPER.horse, 13, 7, 0, 'structure'],
      [SHOP.barrel, 17, 3, 0, 'structure'],
    ],
    [HEARTHFOLD_WEAVER_VERSION]:
      map.building.floor === 0
        ? [
            [WEAVER.loom, 5, 5.5, 0, 'structure'],
            [SHOP.counter, 14, 5.5, 0, 'structure'],
            [TAILOR.cloth, 13, 12, 0, 'structure'],
            [WEAVER.yarn, 3, 15.5, 0, 'structure'],
          ]
        : [
            [WEAVER.wheel, 5, 5.5, 0, 'structure'],
            [TOWNHOUSE.bed, 13, 5.5, 0, 'structure'],
            [TOWNHOUSE.wardrobe, 6, 17, Math.PI, 'structure'],
          ],
    [HEARTHFOLD_TAILOR_VERSION]: [
      [TAILOR.table, 6, 4, 0, 'structure'],
      [TAILOR.cloth, 21, 3.5, 0, 'structure'],
      [TOWNHOUSE.wardrobe, 21, 8, 0, 'structure'],
      [WEAVER.yarn, 12, 4, 0, 'structure'],
    ],
    [HEARTHFOLD_HERBALIST_VERSION]: [
      [HERBALIST.distiller, 5, 4, 0, 'structure'],
      [SHOP.shelves, 16, 2.5, 0, 'structure'],
      [HERBALIST.dryingRack, 10, 4, 0, 'path', 9],
    ],
    [HEARTHFOLD_HEALER_VERSION]: [
      [KIT.bed, 4, 5, 0, 'structure'],
      [KIT.hearth, 10, 3.15, 0, 'structure'],
      [HEALER.cabinet, 17, 3, 0, 'structure'],
      [HEALER.basin, 16, 8, 0, 'structure'],
      [KIT.chair, 11, 10, Math.PI, 'structure'],
    ],
    [HEARTHFOLD_INN_VERSION]:
      map.building.floor === 0
        ? [
            [SHOP.counter, 10, 6, 0, 'structure'],
            [TOWNHOUSE.bench, 5.5, 11, 0, 'structure'],
            [SHOP.barrel, 35, 6, 0, 'structure'],
          ]
        : [
            [KIT.bed, 6, 6, 0, 'structure'],
            [KIT.bed, 33, 6, 0, 'structure'],
            [TOWNHOUSE.wardrobe, 4, 16, 0, 'structure'],
            [TOWNHOUSE.wardrobe, 36, 16, 0, 'structure'],
          ],
    [HEARTHFOLD_TAVERN_VERSION]: [
      [SHOP.counter, 20, 4, 0, 'structure'],
      [TAVERN.mugs, 20, 4, 0, 'path', 2.55],
      [SHOP.barrel, 24, 8, 0, 'structure'],
      [TAVERN.stool, 18, 8, 0, 'structure'],
      [LOG.table, 8, 5, 0, 'structure'],
      [KIT.chair, 6, 9, Math.PI, 'structure'],
      [LOG.table, 7, 18, 0, 'structure'],
      [TOWNHOUSE.bench, 3.5, 17, Math.PI / 2, 'structure'],
      [KIT.chair, 10, 21, Math.PI, 'structure'],
      [TAVERN.chandelier, 12, 6, 0, 'path', 9],
    ],
    [HEARTHFOLD_MERCHANT_VERSION]:
      map.building.floor === 0
        ? [
            [SHOP.counter, 14, 6, 0, 'structure'],
            [MERCHANT.scales, 14, 6, 0, 'path', 2.55],
            [SHOP.shelves, 25, 4.5, 0, 'structure'],
            [MERCHANT.apples, 5, 5, 0, 'structure'],
            [SHOP.barrel, 31, 5.5, 0, 'structure'],
          ]
        : [
            [TOWNHOUSE.bed, 27, 5.5, 0, 'structure'],
            [TOWNHOUSE.desk, 24, 11, 0, 'structure'],
            [TOWNHOUSE.wardrobe, 29, 16.5, Math.PI, 'structure'],
            [KIT.chair, 24, 14, Math.PI, 'structure'],
          ],
    [HEARTHFOLD_BARN_VERSION]: [
      [BARN.hay, 5, 5, 0, 'structure'],
      [BARN.hay, 28, 4.5, Math.PI / 2, 'structure'],
      [BARN.straw, 5, 14, 0, 'structure'],
      [BARN.wheat, 27, 14.5, 0, 'structure'],
      [SHOP.barrel, 22, 4, 0, 'structure'],
    ],
    [HEARTHFOLD_CHAPEL_VERSION]: [
      [CHAPEL.altar, 22, 40 / 3, Math.PI / 2, 'structure'],
      [CHAPEL.pew, 9, 6, Math.PI / 2, 'structure'],
      [CHAPEL.pew, 15, 6, Math.PI / 2, 'structure'],
      [CHAPEL.pew, 9, 20, Math.PI / 2, 'structure'],
      [CHAPEL.pew, 15, 20, Math.PI / 2, 'structure'],
      [CHAPEL.candles, 21, 4.5, 0, 'structure'],
    ],
  }[version];
  const richerOpenBuildings = {
    [HEARTHFOLD_SMITHY_VERSION]: [
      [DECOR.smithRack, 5, 2.2, 0, 'path', 4.2],
      [DECOR.coal, 3, 13.5, 0, 'structure'],
    ],
    [HEARTHFOLD_CARPENTER_VERSION]: [
      [CARPENTER.workbench, 5, 6, 0, 'structure'],
      [CARPENTER.sawhorse, 22, 5, 0, 'structure'],
      [CARPENTER.rack, 10, 1, 0, 'path', 4.2],
      [CARPENTER.lumber, 15, 2.5, 0, 'structure'],
      [DECOR.shelf, 17, 0.66, 0, 'path', 5],
      [SHOP.crate, 19.5, 10.5, 0, 'structure'],
      [SHOP.crate, 19.5, 10.5, 0, 'structure', 1.61],
    ],
    [HEARTHFOLD_BARN_VERSION]: [
      [BARN.hay, 3.5, 14, 0, 'structure'],
      [BARN.hay, 29.5, 12, Math.PI / 2, 'structure'],
      [BARN.hay, 3.5, 14, 0, 'structure', 2.81],
      [BARN.hay, 29.5, 12, Math.PI / 2, 'structure', 2.81],
      [BARN.straw, 4, 9, 0, 'structure'],
      [BARN.wheat, 29, 6, 0, 'structure'],
      [BAKERY.grain, 10, 2, 0, 'structure'],
      [BAKERY.grain, 12.5, 2, 0, 'structure'],
      [BAKERY.grain, 16, 2, 0, 'structure'],
      [BAKERY.grain, 18.5, 2, 0, 'structure'],
      [BAKERY.grain, 22, 2, 0, 'structure'],
      [BAKERY.grain, 24, 2, 0, 'structure'],
      [SHOP.barrel, 30, 8, 0, 'structure'],
      [SHOP.crate, 4, 18, 0, 'structure'],
      [SHOP.crate, 4, 18, 0, 'structure', 1.61],
    ],
  };
  const selected = richDecor ? (richerOpenBuildings[version] ?? furnishings) : furnishings;
  const placements = selected.map(([modelKey, x, z, angle, type, y = 0]) =>
    authoredPlacement(map, modelKey, { x: x + offsetX, y, z: z + offsetZ }, angle, type)
  );
  if (version === HEARTHFOLD_TAILOR_VERSION) applyHearthfoldTailorClothPalettes(placements);
  return applyHearthfoldShelfFinishes(placements, map, version, map.building.floor);
}

export function hearthfoldCottageFurniture(map) {
  return furnitureFor(HEARTHFOLD_COTTAGE_VERSION, map);
}

export function hearthfoldBuildingFurniture(spec, map, options) {
  if (getHearthfoldVillageSupport(spec)) return [];
  if (!isHearthfoldBuilding(spec)) throw new Error('Choose a Hearthfold building');
  return furnitureFor(spec.appearance.kit, map, options);
}
