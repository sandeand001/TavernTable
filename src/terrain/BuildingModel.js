import {
  HEARTHFOLD_BAKERY_VERSION,
  HEARTHFOLD_BARN_VERSION,
  HEARTHFOLD_CARPENTER_VERSION,
  HEARTHFOLD_CHAPEL_VERSION,
  HEARTHFOLD_COTTAGE_VERSION,
  HEARTHFOLD_COOPER_VERSION,
  HEARTHFOLD_HERBALIST_VERSION,
  HEARTHFOLD_HEALER_VERSION,
  HEARTHFOLD_INN_VERSION,
  HEARTHFOLD_INN_FACADE_WINDOWS,
  HEARTHFOLD_LOG_HOME_VERSION,
  HEARTHFOLD_MERCHANT_VERSION,
  HEARTHFOLD_SMITHY_VERSION,
  HEARTHFOLD_TAILOR_VERSION,
  HEARTHFOLD_TAVERN_VERSION,
  HEARTHFOLD_VILLAGE_SHOP_VERSION,
  HEARTHFOLD_TOWNHOUSE_VERSION,
  HEARTHFOLD_WEAVER_VERSION,
  HEARTHFOLD_FARMHOUSE_VERSION,
  HEARTHFOLD_STABLE_VERSION,
  HEARTHFOLD_GRANARY_VERSION,
} from '../config/assets/HearthfoldAssets.js';
import {
  HEARTHFOLD_VILLAGE_SUPPORT_VERSIONS,
  getHearthfoldVillageSupport,
  hearthfoldVillageNativeLevels,
} from '../config/assets/HearthfoldVillageAssets.js';
import { hearthfoldVillageSupportVolumes } from './HearthfoldVillageModel.js';

const HEARTHFOLD_LEVEL_ENTRANCE_KITS = [
  HEARTHFOLD_COTTAGE_VERSION,
  HEARTHFOLD_LOG_HOME_VERSION,
  HEARTHFOLD_VILLAGE_SHOP_VERSION,
  HEARTHFOLD_TOWNHOUSE_VERSION,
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
  HEARTHFOLD_FARMHOUSE_VERSION,
  HEARTHFOLD_STABLE_VERSION,
  HEARTHFOLD_GRANARY_VERSION,
  ...HEARTHFOLD_VILLAGE_SUPPORT_VERSIONS,
];

export const ROOF_TYPES = ['flat', 'gable', 'hipped', 'conical', 'domed', 'none', 'battlement'];
export const BUILDING_SIDES = ['north', 'east', 'south', 'west'];
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value);
const finite = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const copy = (value) => JSON.parse(JSON.stringify(value));
const EPSILON = 1e-6;

export function isHearthfoldJettyBuilding(spec) {
  return [HEARTHFOLD_INN_VERSION, HEARTHFOLD_MERCHANT_VERSION].includes(spec.appearance?.kit);
}

export function structureDisplayName(spec) {
  const label = {
    building: 'Building',
    turret: 'Turret',
    cellar: 'Cellar',
    wall: 'Wall',
    dome: 'Dome',
    cave: 'Cave',
    tunnel: 'Tunnel',
  }[spec.kind];
  if (!label || typeof spec.id !== 'string')
    throw new Error('A structure identifier requires a valid definition');
  return spec.name ?? `${label} ${spec.id.replace(/^structure-/, '').slice(0, 55)}`;
}

export function buildingStoreys(spec) {
  return spec.building?.levels?.length ?? spec.heightFeet / 10;
}

export function buildingLevels(spec, { includeDeck = true } = {}) {
  const levels = spec.building?.levels
    ? copy(spec.building.levels)
    : Array.from({ length: spec.heightFeet / 10 }, (_, id) => ({
        id,
        elevationFeet: spec.kind === 'cellar' ? -(id + 1) * 10 : id * 10,
        openings: [],
      }));
  if (includeDeck && spec.building?.roof === 'battlement' && spec.kind !== 'cellar')
    levels.push({ id: 100, elevationFeet: spec.heightFeet, openings: [], roofDeck: true });
  return levels.sort((a, b) => a.elevationFeet - b.elevationFeet);
}

export function buildingLevelElevation(spec, id) {
  const level = buildingLevels(spec).find((entry) => entry.id === id);
  if (!level) throw new Error('The selected building level no longer exists');
  return level.elevationFeet;
}

export function buildingLevelHeight(spec, id) {
  const levels = buildingLevels(spec),
    index = levels.findIndex((entry) => entry.id === id);
  if (index < 0 || levels[index].roofDeck)
    throw new Error('Choose an interior level, not the battlement deck');
  const ceiling =
    levels[index + 1]?.elevationFeet ?? (spec.kind === 'cellar' ? 0 : spec.heightFeet);
  return ceiling - levels[index].elevationFeet;
}

export function explicitBuilding(spec) {
  const levels = buildingLevels(spec, { includeDeck: false });
  return {
    ...copy(spec.building),
    version: 3,
    levels,
    nextLevelId: spec.building.nextLevelId ?? Math.max(...levels.map((level) => level.id)) + 1,
  };
}

export function changeBuildingLevelHeight(spec, id, heightFeet) {
  if (!Number.isFinite(heightFeet) || heightFeet < 10 || heightFeet % 5 !== 0)
    throw new Error('Room heights use five-foot steps, starting at ten feet');
  const delta = heightFeet - buildingLevelHeight(spec, id),
    building = explicitBuilding(spec);
  const elevation = buildingLevelElevation(spec, id);
  for (const level of building.levels) {
    if (spec.kind === 'cellar' ? level.elevationFeet <= elevation : level.elevationFeet > elevation)
      level.elevationFeet += spec.kind === 'cellar' ? -delta : delta;
  }
  const total = spec.heightFeet + delta;
  if (total > 100) throw new Error('The structure height or cellar depth cannot exceed 100 feet');
  return { ...spec, heightFeet: total, building };
}

export function removeBuildingLevel(spec, id) {
  const levels = buildingLevels(spec, { includeDeck: false });
  if (!levels.some((level) => level.id === id))
    throw new Error('Select an existing interior floor');
  if (levels[0]?.id === id || levels.length === 1)
    throw new Error('Keep the ground or lowest base floor; remove an upper slab instead');
  if (
    [...spec.building.windows, ...spec.building.balconies].some((feature) => feature.floor === id)
  )
    throw new Error(
      'Move or remove the windows and balconies assigned to this floor before removing it'
    );
  const building = explicitBuilding(spec);
  building.levels = building.levels.filter((level) => level.id !== id);
  return { ...spec, building };
}

export function addBuildingLevel(spec) {
  const building = explicitBuilding(spec);
  if (building.levels.length >= 10)
    throw new Error('A structure supports at most ten interior levels');
  const id = building.nextLevelId;
  if (id >= 100) throw new Error('This structure has reached its level-identity limit');
  building.nextLevelId = id + 1;
  const heightFeet = spec.heightFeet + 10;
  if (heightFeet > 100)
    throw new Error('The structure height or cellar depth cannot exceed 100 feet');
  building.levels.push({
    id,
    elevationFeet: spec.kind === 'cellar' ? -heightFeet : spec.heightFeet,
    openings: [],
  });
  return { ...spec, heightFeet, building };
}

export function buildingSignature(spec) {
  const sorted = (value) =>
    Array.isArray(value)
      ? value.map(sorted)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, sorted(value[key])])
          )
        : value;
  return JSON.stringify(sorted(spec));
}

export function buildingForHeight(building, heightFeet) {
  if (building.levels?.every((level) => level.elevationFeet < 0)) {
    const levels = copy(building.levels);
    const lowest = levels.reduce((a, b) => (a.elevationFeet < b.elevationFeet ? a : b));
    lowest.elevationFeet = -heightFeet;
    return { ...building, levels };
  }
  const levels = building.levels?.filter((level) => level.elevationFeet < heightFeet);
  const kept = levels ? new Set(levels.map((level) => level.id)) : null;
  const elevation = (window) =>
    levels?.find((level) => level.id === window.floor)?.elevationFeet ?? window.floor * 10;
  const floors = heightFeet / 10;
  return {
    ...building,
    ...(levels ? { levels } : {}),
    windows: building.windows
      .filter((window) => (kept ? kept.has(window.floor) : window.floor < floors))
      .map((window) => ({
        ...window,
        heightFeet: Math.min(
          window.heightFeet,
          heightFeet - elevation(window) - window.sillFeet - 1
        ),
      }))
      .filter((window) => window.heightFeet >= 0.5),
    balconies: building.balconies.filter((balcony) =>
      kept ? kept.has(balcony.floor) : balcony.floor < floors
    ),
  };
}

export function buildingDimensions(spec) {
  return spec.kind === 'turret'
    ? { length: spec.diameterFeet, width: spec.diameterFeet }
    : { length: spec.lengthFeet, width: spec.widthFeet };
}

export function buildingFeatureLimits(spec, kind, feature) {
  const { length, width } = buildingDimensions(spec);
  const span = ['north', 'south'].includes(feature?.side) ? length : width;
  const margin = kind === 'window' && spec.kind === 'turret' ? 3 : 1;
  return {
    span,
    margin,
    minWidthFeet: kind === 'window' ? 0.5 : 2.5,
    maxWidthFeet: span - margin * 2,
    minHeightFeet: 0.5,
    maxHeightFeet:
      spec.heightFeet - buildingLevelElevation(spec, feature.floor) - feature.sillFeet - 1,
    minSillFeet: 0.5,
    maxSillFeet: Math.max(8.5, buildingLevelHeight(spec, feature.floor) - 1.5),
    minDepthFeet: 2.5,
    maxDepthFeet: 30,
  };
}

export function buildingStairs(spec, riseFeet = 10) {
  if (!Number.isFinite(riseFeet) || riseFeet < 5 || riseFeet % 5 !== 0 || riseFeet > 100)
    throw new Error('Physical stairs require a positive five-foot rise');
  if (
    [HEARTHFOLD_TOWNHOUSE_VERSION, HEARTHFOLD_WEAVER_VERSION].includes(spec.appearance?.kit) ||
    isHearthfoldJettyBuilding(spec)
  ) {
    if (riseFeet !== 10) throw new Error('The Hearthfold straight staircase needs a ten-foot rise');
    const feet = (metres) => (metres * 10) / 3;
    const x = feet(6.5);
    const bottomZ = feet(4.5);
    const steps = Array.from({ length: 15 }, (_, index) => {
      const top = feet((index + 1) * 0.2);
      const z = bottomZ - feet(index * 0.26);
      return {
        id: `step-${index}`,
        bounds: {
          min: { x: feet(6), y: top - feet(0.06), z: z - feet(0.175) },
          max: { x: feet(6.96), y: top, z: z + feet(0.095) },
        },
      };
    });
    const layout = {
      steps,
      path: steps.map((step, index) => ({
        x,
        y: step.bounds.max.y,
        z: bottomZ - feet(index * 0.26),
      })),
      entry: { x, y: 0, z: feet(4.95) },
      exit: { x: feet(6) - 1, y: 0, z: bottomZ - feet(14 * 0.26) },
      hole: {
        min: { x: feet(6), y: -1000, z: 0 },
        max: { x: feet(8), y: 1000, z: feet(4) },
      },
    };
    if (!isHearthfoldJettyBuilding(spec)) return layout;
    const shiftX = spec.appearance?.kit === HEARTHFOLD_MERCHANT_VERSION ? -feet(2) : 0;
    const rotate = (point) => ({
      x: point.z + feet(4) + shiftX,
      y: point.y,
      z: feet(10) - point.x,
    });
    const rotateBounds = ({ min, max }) => ({
      min: { x: min.z + feet(4) + shiftX, y: min.y, z: feet(10) - max.x },
      max: { x: max.z + feet(4) + shiftX, y: max.y, z: feet(10) - min.x },
    });
    return {
      steps: layout.steps.map((step) => ({ ...step, bounds: rotateBounds(step.bounds) })),
      path: layout.path.map(rotate),
      entry: rotate(layout.entry),
      exit: rotate(layout.exit),
      hole: rotateBounds(layout.hole),
    };
  }
  const { length, width } = buildingDimensions(spec);
  const dx = spec.kind === 'turret' ? length / 2 - 11.25 : 0;
  const dz =
    spec.kind === 'turret'
      ? width / 2 - 10
      : spec.kind === 'cellar' && spec.building?.cellarLayout
        ? width - 20
        : 0;
  const steps = [],
    path = [];
  const add = (id, x0, z0, x1, z1, top) =>
    steps.push({
      id,
      bounds: {
        min: { x: x0 + dx, y: top - 0.5, z: z0 + dz },
        max: { x: x1 + dx, y: top, z: z1 + dz },
      },
    });
  const flights = riseFeet / 5;
  for (let flight = 0; flight < flights; flight++) {
    const east = flight % 2 === 0,
      base = flight * 5;
    for (let i = 0; i < 4; i++) {
      const x = east ? 5 + i * 2.5 : 12.5 - i * 2.5,
        z = east ? 5 : 10,
        top = base + (i + 1) * 1.25;
      add(`step-${flight * 4 + i}`, x, z, x + 2.5, z + 5, top);
      path.push({ x: x + 1.25 + dx, y: top, z: z + 2.5 + dz });
    }
    if (east) {
      add(flight === 0 ? 'landing' : `landing-${flight}`, 15, 5, 20, 15, base + 5);
      path.push({ x: 17.5 + dx, y: base + 5, z: 7.5 + dz });
      if (flight < flights - 1) path.push({ x: 17.5 + dx, y: base + 5, z: 12.5 + dz });
    } else if (flight < flights - 1) {
      add(`landing-${flight}`, 0, 5, 5, 15, base + 5);
      path.push(
        { x: 2.5 + dx, y: base + 5, z: 12.5 + dz },
        { x: 2.5 + dx, y: base + 5, z: 7.5 + dz }
      );
    }
  }
  return {
    steps,
    path,
    entry: { x: 2.5 + dx, y: 0, z: 7.5 + dz },
    exit: flights % 2 ? { x: 17.5 + dx, y: 0, z: 2.5 + dz } : { x: 2.5 + dx, y: 0, z: 12.5 + dz },
    hole: { min: { x: 5 + dx, y: -1000, z: 5 + dz }, max: { x: 20 + dx, y: 1000, z: 15 + dz } },
  };
}

function clearLanding(spec, feature) {
  if (!spec.building.stairs) return true;
  const levels = buildingLevels(spec),
    index = levels.findIndex((level) => level.id === feature.floor);
  const { length, width } = buildingDimensions(spec),
    layout = buildingStairs(
      spec,
      index < levels.length - 1 ? levels[index + 1].elevationFeet - levels[index].elevationFeet : 10
    );
  const p = buildingWallPoint(spec, feature.side, feature.u, spec.kind === 'turret' ? -3 : -2.5, 0);
  const x = p.x + length / 2,
    z = p.z + width / 2;
  const overlaps = (bounds) =>
    x + 0.5 > bounds.min.x &&
    x - 0.5 < bounds.max.x &&
    z + 0.5 > bounds.min.z &&
    z - 0.5 < bounds.max.z;
  if (index > 0 && overlaps(layout.hole)) return false;
  if (
    index < levels.length - 1 &&
    layout.steps.some(
      (step) => overlaps(step.bounds) && step.bounds.min.y < 5 && step.bounds.max.y > 0
    )
  )
    return false;
  return true;
}

const WINDOW_SPACING = Object.freeze({ residential: 25, civic: 20, fortress: 30 });

export function createWindowLayout(
  style,
  sides = BUILDING_SIDES,
  seed = undefined,
  rhythm = 'varied'
) {
  if (
    !Object.hasOwn(WINDOW_SPACING, style) ||
    !Array.isArray(sides) ||
    sides.some((side) => !BUILDING_SIDES.includes(side)) ||
    new Set(sides).size !== sides.length ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff ||
    !['varied', 'symmetric'].includes(rhythm) ||
    (rhythm === 'symmetric' && style !== 'fortress')
  )
    throw new Error('Choose a valid automatic window style and unique wall sides');
  return {
    version: rhythm === 'symmetric' ? 3 : 2,
    style,
    sides: [...sides],
    seed,
    ...(rhythm === 'symmetric' ? { rhythm } : {}),
  };
}

export function normalizeBuilding(input, spec) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some(
      (key) =>
        ![
          'version',
          'roof',
          'roofRiseFeet',
          'autoWindows',
          'entryDoor',
          'interiorMode',
          'entranceStyle',
          'facadeWindowLayout',
          'nativeWindowLayout',
          'nativeRoofAccess',
          'windows',
          'removedWindows',
          'balconies',
          'stairs',
          'levels',
          'access',
          'nextLevelId',
          'windowLayout',
          'cellarLayout',
        ].includes(key)
    )
  )
    throw new Error('The saved building definition is invalid');
  const building = {
    version: input.version ?? 2,
    roof:
      input.roof ??
      (spec.kind === 'turret' ? 'battlement' : spec.kind === 'cellar' ? 'none' : 'gable'),
    roofRiseFeet: input.roofRiseFeet ?? 5,
    autoWindows: input.autoWindows ?? spec.kind !== 'cellar',
    ...(input.entryDoor !== undefined ? { entryDoor: copy(input.entryDoor) } : {}),
    ...(input.interiorMode !== undefined ? { interiorMode: input.interiorMode } : {}),
    ...(input.entranceStyle !== undefined ? { entranceStyle: input.entranceStyle } : {}),
    ...(input.facadeWindowLayout !== undefined
      ? { facadeWindowLayout: input.facadeWindowLayout }
      : {}),
    ...(input.nativeWindowLayout !== undefined
      ? { nativeWindowLayout: input.nativeWindowLayout }
      : {}),
    ...(input.nativeRoofAccess !== undefined ? { nativeRoofAccess: input.nativeRoofAccess } : {}),
    stairs: input.stairs ?? true,
    windows: copy(input.windows ?? []),
    removedWindows: copy(input.removedWindows ?? []),
    balconies: copy(input.balconies ?? []),
    ...(input.levels ? { levels: copy(input.levels) } : {}),
    ...(input.access ? { access: copy(input.access) } : {}),
    ...(input.nextLevelId !== undefined ? { nextLevelId: input.nextLevelId } : {}),
  };
  if (input.windowLayout !== undefined) {
    const layout = input.windowLayout;
    if (
      !layout ||
      typeof layout !== 'object' ||
      Array.isArray(layout) ||
      ![2, 3].includes(layout.version) ||
      Object.keys(layout).some(
        (key) =>
          ![
            'version',
            'style',
            'sides',
            'seed',
            ...(layout.version === 3 ? ['rhythm'] : []),
          ].includes(key)
      ) ||
      layout.seed === undefined ||
      (layout.version === 3 && layout.rhythm !== 'symmetric') ||
      !Array.isArray(layout.sides)
    )
      throw new Error('The saved automatic window layout is invalid');
    building.windowLayout = createWindowLayout(
      layout.style,
      layout.sides,
      layout.seed,
      layout.version === 3 ? layout.rhythm : 'varied'
    );
  }
  if (input.cellarLayout !== undefined) {
    const layout = input.cellarLayout;
    if (
      spec.kind !== 'cellar' ||
      !layout ||
      typeof layout !== 'object' ||
      Array.isArray(layout) ||
      Object.keys(layout).some((key) => !['version', 'style', 'seed'].includes(key)) ||
      layout.version !== 1 ||
      layout.style !== 'castle-dungeon' ||
      !Number.isInteger(layout.seed) ||
      !finite(layout.seed, 0, 0xffffffff)
    )
      throw new Error('The saved cellar layout is invalid');
    building.cellarLayout = copy(layout);
  }
  if (spec.kind === 'cellar' && !building.levels) {
    building.version = 3;
    const count = Math.max(1, Math.floor(spec.heightFeet / 10));
    building.levels = Array.from({ length: count }, (_, id) => ({
      id,
      elevationFeet: id === count - 1 ? -spec.heightFeet : -(id + 1) * 10,
      openings: [],
    }));
  }
  if (spec.kind === 'cellar' && !building.access)
    building.access = { kind: 'none', structureId: null, xFeet: 0, zFeet: 0 };
  if (
    spec.kind === 'cellar' &&
    (building.roof !== 'none' ||
      building.autoWindows ||
      building.windows.length ||
      building.balconies.length)
  )
    throw new Error('Cellars use excavated rooms without above-ground roofs, windows or balconies');
  if (building.levels) {
    const ids = new Set(),
      { length, width } = buildingDimensions(spec);
    const sourceElevations = getHearthfoldVillageSupport(spec)?.levelElevationsFeet;
    if (
      building.version !== 3 ||
      !Array.isArray(building.levels) ||
      !building.levels.length ||
      building.levels.length > 10
    )
      throw new Error('A custom building needs one to ten explicitly defined levels');
    let previous = -Infinity;
    for (const level of [...building.levels].sort((a, b) => a.elevationFeet - b.elevationFeet)) {
      if (
        !level ||
        !Number.isInteger(level.id) ||
        level.id < 0 ||
        level.id >= 100 ||
        ids.has(level.id) ||
        Object.keys(level).some((key) => !['id', 'elevationFeet', 'openings'].includes(key)) ||
        !finite(
          level.elevationFeet,
          spec.kind === 'cellar' ? -spec.heightFeet : 0,
          spec.kind === 'cellar' ? -10 : spec.heightFeet - 10
        ) ||
        (level.elevationFeet % 5 !== 0 &&
          !hearthfoldVillageNativeLevels(spec).some(
            (native) =>
              native.id === level.id &&
              Math.abs(native.elevationFeet - level.elevationFeet) < EPSILON
          ) &&
          !sourceElevations?.some(
            (elevation, id) =>
              id === level.id && Math.abs(elevation - level.elevationFeet) < EPSILON
          )) ||
        level.elevationFeet - previous < 10 ||
        !Array.isArray(level.openings) ||
        level.openings.length > 32
      )
        throw new Error(
          'Level elevations use five-foot steps with at least ten feet of room height'
        );
      ids.add(level.id);
      previous = level.elevationFeet;
      const holes = new Set();
      for (const hole of level.openings) {
        if (
          !hole ||
          !identifier(hole.id) ||
          holes.has(hole.id) ||
          Object.keys(hole).some(
            (key) => !['id', 'xFeet', 'zFeet', 'lengthFeet', 'widthFeet'].includes(key)
          ) ||
          !finite(hole.xFeet, 0, length) ||
          !finite(hole.zFeet, 0, width) ||
          !finite(hole.lengthFeet, 5, length) ||
          !finite(hole.widthFeet, 5, width) ||
          ['xFeet', 'zFeet', 'lengthFeet', 'widthFeet'].some((key) => hole[key] % 5 !== 0) ||
          hole.xFeet + hole.lengthFeet > length ||
          hole.zFeet + hole.widthFeet > width
        )
          throw new Error(
            'Floor openings require valid five-foot rectangular bounds within the footprint'
          );
        holes.add(hole.id);
      }
    }
    if (
      spec.kind !== 'cellar' &&
      !building.levels.some((level) => level.id === 0 && level.elevationFeet === 0)
    )
      throw new Error('Keep the ground floor at the building base');
    if (
      building.nextLevelId !== undefined &&
      (!Number.isInteger(building.nextLevelId) ||
        building.nextLevelId <= Math.max(...building.levels.map((level) => level.id)) ||
        building.nextLevelId > 100)
    )
      throw new Error('The saved building has an invalid next-level identity');
    if (
      spec.kind === 'cellar' &&
      Math.min(...building.levels.map((level) => level.elevationFeet)) !== -spec.heightFeet
    )
      throw new Error('The lowest cellar floor must match the excavation depth');
  } else if (building.version === 3 || building.nextLevelId !== undefined)
    throw new Error('The custom building definition is missing its levels');
  if (
    building.access &&
    (spec.kind !== 'cellar' ||
      !['none', 'stairs', 'ladder'].includes(building.access.kind) ||
      (building.access.structureId !== null && !identifier(building.access.structureId)) ||
      !finite(building.access.xFeet, -spec.lengthFeet / 2, spec.lengthFeet / 2) ||
      !finite(building.access.zFeet, -spec.widthFeet / 2, spec.widthFeet / 2) ||
      Object.keys(building.access).some(
        (key) => !['kind', 'structureId', 'xFeet', 'zFeet'].includes(key)
      ))
  )
    throw new Error('Choose a valid cellar access type, building and position');
  const floors = building.levels?.length ?? buildingStoreys(spec);
  const { length, width } = buildingDimensions(spec);
  if (
    ![2, 3].includes(building.version) ||
    !Number.isInteger(floors) ||
    floors < 1 ||
    floors > 10 ||
    Math.abs(spec.angleRadians / (Math.PI / 2) - Math.round(spec.angleRadians / (Math.PI / 2))) >
      1e-7 ||
    !ROOF_TYPES.includes(building.roof) ||
    (building.version === 3 && spec.heightFeet % 5 !== 0) ||
    !finite(building.roofRiseFeet, 1, 30) ||
    typeof building.autoWindows !== 'boolean' ||
    typeof building.stairs !== 'boolean' ||
    (building.interiorMode !== undefined &&
      (spec.kind !== 'building' ||
        ![
          HEARTHFOLD_INN_VERSION,
          HEARTHFOLD_TAVERN_VERSION,
          HEARTHFOLD_CHAPEL_VERSION,
          HEARTHFOLD_VILLAGE_SHOP_VERSION,
          HEARTHFOLD_LOG_HOME_VERSION,
          HEARTHFOLD_COOPER_VERSION,
          HEARTHFOLD_HERBALIST_VERSION,
          HEARTHFOLD_COTTAGE_VERSION,
          HEARTHFOLD_TOWNHOUSE_VERSION,
          HEARTHFOLD_BAKERY_VERSION,
          HEARTHFOLD_WEAVER_VERSION,
          HEARTHFOLD_TAILOR_VERSION,
          HEARTHFOLD_HEALER_VERSION,
          HEARTHFOLD_MERCHANT_VERSION,
          HEARTHFOLD_FARMHOUSE_VERSION,
          HEARTHFOLD_GRANARY_VERSION,
          ...HEARTHFOLD_VILLAGE_SUPPORT_VERSIONS,
        ].includes(spec.appearance?.kit) ||
        (building.interiorMode !== 'separate' &&
          !(
            building.interiorMode === 'open' && getHearthfoldVillageSupport(spec)?.mode === 'open'
          )))) ||
    (building.entranceStyle !== undefined &&
      (spec.kind !== 'building' ||
        !HEARTHFOLD_LEVEL_ENTRANCE_KITS.includes(spec.appearance?.kit) ||
        building.entranceStyle !== 'level')) ||
    (building.facadeWindowLayout !== undefined &&
      (spec.appearance?.kit !== HEARTHFOLD_INN_VERSION ||
        building.interiorMode !== 'separate' ||
        building.facadeWindowLayout !== HEARTHFOLD_INN_FACADE_WINDOWS)) ||
    (building.nativeWindowLayout !== undefined &&
      (![
        HEARTHFOLD_CARPENTER_VERSION,
        HEARTHFOLD_BARN_VERSION,
        HEARTHFOLD_SMITHY_VERSION,
        HEARTHFOLD_STABLE_VERSION,
      ].includes(spec.appearance?.kit) ||
        building.nativeWindowLayout !== 1 ||
        building.autoWindows)) ||
    (building.nativeRoofAccess !== undefined &&
      (building.nativeRoofAccess !== 1 ||
        getHearthfoldVillageSupport(spec)?.cityKind !== 'cityGatehouse')) ||
    !Array.isArray(building.windows) ||
    building.windows.length > 64 ||
    !Array.isArray(building.balconies) ||
    building.balconies.length > 16 ||
    !Array.isArray(building.removedWindows) ||
    building.removedWindows.length > 256 ||
    building.removedWindows.some((id) => !identifier(id))
  )
    throw new Error(
      'Buildings use ten-foot storeys and quarter-turn orientations, with a valid roof and features'
    );
  if (building.entryDoor !== undefined) {
    const entry = building.entryDoor;
    const span = ['east', 'west'].includes(entry?.side) ? width : length;
    const entryWallHeight =
      getHearthfoldVillageSupport(spec)?.entryWallHeightFeet ??
      buildingLevelHeight({ ...spec, building }, 0);
    if (
      spec.kind !== 'building' ||
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      Object.keys(entry).some((key) => !['side', 'u', 'widthFeet', 'heightFeet'].includes(key)) ||
      (entry.side !== undefined && !BUILDING_SIDES.includes(entry.side)) ||
      !finite(entry.u, 0, 1) ||
      !finite(entry.widthFeet, 2.5, span - 2) ||
      !finite(entry.heightFeet, 5, entryWallHeight - 1) ||
      entry.u * span - entry.widthFeet / 2 < 1 - EPSILON ||
      entry.u * span + entry.widthFeet / 2 > span - 1 + EPSILON
    )
      throw new Error('The building entrance must fit its ground-floor wall');
  }
  if (
    floors > 1 &&
    building.stairs &&
    (spec.kind === 'turret' ? spec.diameterFeet < 25 : length < 20 || width < 15)
  )
    throw new Error(
      'Multiple floors with stairs need at least 20 by 15 feet, or a 25-foot turret diameter'
    );
  const ids = new Set();
  for (const [kind, features] of [
    ['window', building.windows],
    ['balcony', building.balconies],
  ]) {
    for (const feature of features) {
      const allowed =
        kind === 'window'
          ? ['id', 'floor', 'side', 'u', 'widthFeet', 'heightFeet', 'sillFeet']
          : ['id', 'floor', 'side', 'u', 'widthFeet', 'depthFeet'];
      const wallLength = ['north', 'south'].includes(feature?.side) ? length : width;
      const limits = buildingFeatureLimits({ ...spec, building }, kind, feature || {});
      if (
        !feature ||
        !identifier(feature.id) ||
        ids.has(feature.id) ||
        Object.keys(feature).some((key) => !allowed.includes(key)) ||
        !Number.isInteger(feature.floor) ||
        feature.floor < (kind === 'balcony' ? 1 : 0) ||
        !buildingLevels({ ...spec, building }, { includeDeck: false }).some(
          (level) => level.id === feature.floor
        ) ||
        !BUILDING_SIDES.includes(feature.side) ||
        !finite(feature.u, 0, 1) ||
        !finite(feature.widthFeet, limits.minWidthFeet, limits.maxWidthFeet) ||
        feature.u * wallLength - feature.widthFeet / 2 < limits.margin - 1e-7 ||
        feature.u * wallLength + feature.widthFeet / 2 > wallLength - limits.margin + 1e-7 ||
        (kind === 'window' &&
          (!finite(feature.heightFeet, limits.minHeightFeet, limits.maxHeightFeet) ||
            !finite(feature.sillFeet, limits.minSillFeet, limits.maxSillFeet))) ||
        (kind === 'balcony' && !finite(feature.depthFeet, limits.minDepthFeet, limits.maxDepthFeet))
      )
        throw new Error(`The building has an invalid ${kind} position or size`);
      if (spec.kind === 'turret' && Math.abs(feature.u - 0.5) > EPSILON)
        throw new Error('Round bases use centred windows and balconies on each cardinal wall');
      ids.add(feature.id);
      if (
        kind === 'window' &&
        feature.floor === 0 &&
        feature.side === 'south' &&
        Math.abs(feature.u - buildingEntryDoor({ ...spec, building }).u) * wallLength <
          (feature.widthFeet + buildingEntryDoor({ ...spec, building }).widthFeet) / 2 + 1 - EPSILON
      )
        throw new Error('Leave a wall post between the window and the entrance door');
      if (kind === 'balcony' && !clearLanding({ ...spec, building }, feature))
        throw new Error('The stairs occupy this balcony doorway; choose another wall position');
    }
  }
  return building;
}

function composedWindows(spec, layout) {
  const { length, width } = buildingDimensions(spec),
    levels = buildingLevels(spec, { includeDeck: false }),
    symmetric = layout.version === 3;
  const result = [];
  for (const [sideIndex, side] of BUILDING_SIDES.entries()) {
    if (!layout.sides.includes(side)) continue;
    const span = ['north', 'south'].includes(side) ? length : width;
    for (const [levelIndex, level] of levels.entries()) {
      const random = createSeededRNG(
        (layout.seed ^
          Math.imul(level.id + 1, 0x85ebca6b) ^
          Math.imul(
            (symmetric ? (['north', 'south'].includes(side) ? 0 : 1) : sideIndex) + 1,
            0xc2b2ae35
          )) >>>
          0,
        173
      );
      const choose = (values) => values[Math.floor(random() * values.length)];
      const roomHeight = buildingLevelHeight(spec, level.id);
      const hall =
        !symmetric &&
        spec.kind !== 'turret' &&
        layout.style !== 'residential' &&
        levelIndex === 1 &&
        levels[levelIndex + 1]?.elevationFeet === level.elevationFeet + roomHeight &&
        span >= 25 &&
        ['north', 'east'].includes(side);
      if (
        !symmetric &&
        !hall &&
        levelIndex > 1 &&
        (level.id + sideIndex + (layout.seed % 4)) % 4 === 2
      )
        continue;
      const count =
        spec.kind === 'turret' || hall
          ? 1
          : symmetric && levelIndex === 0 && side === 'south' && span >= 25
            ? 2
            : Math.min(2, Math.max(1, Math.floor(span / WINDOW_SPACING[layout.style])));
      const shift = symmetric ? 0 : choose([-0.07, 0, 0.07]);
      for (let slot = 0; slot < count; slot++) {
        const sill = hall
          ? choose([1, 1.5, 2])
          : layout.style === 'fortress' && levelIndex === 0
            ? choose([3, 4])
            : choose([1.5, 2, 2.5, 3]);
        const maxHeight = spec.heightFeet - level.elevationFeet - sill - 1;
        const height = Math.min(
          hall
            ? choose([12, 14, 16])
            : layout.style === 'fortress' && levelIndex === 0
              ? choose([3, 4, 5])
              : choose([4, 5, 6, 7]),
          hall ? maxHeight : roomHeight - sill - 1,
          maxHeight
        );
        const apertureWidth = Math.min(
          hall
            ? choose([6, 8, 10])
            : layout.style === 'fortress' && levelIndex === 0
              ? choose([2, 3, 4])
              : layout.style === 'civic'
                ? choose([4, 5, 6, 7])
                : choose([3, 4, 5, 6]),
          span * (count === 2 ? 0.22 : 0.42),
          spec.kind === 'turret' ? span - 6 : span - 2
        );
        const widthFeet = Math.floor(apertureWidth * 2) / 2;
        const u =
          spec.kind === 'turret'
            ? 0.5
            : symmetric
              ? count === 2
                ? slot === 0
                  ? 0.28
                  : 0.72
                : 0.5
              : count === 2
                ? (slot === 0 ? 0.28 : 0.72) + shift
                : !level.id && side === 'south'
                  ? choose([0.22, 0.78])
                  : [0.35, 0.5, 0.65][(levelIndex + sideIndex + (layout.seed % 3)) % 3];
        const window = {
          id: `f${level.id}-${side}-${slot}`,
          floor: level.id,
          side,
          u,
          widthFeet,
          heightFeet: height,
          sillFeet: sill,
        };
        const low = level.elevationFeet + sill,
          high = low + height;
        if (
          result.some(
            (other) =>
              other.side === side &&
              other.floor !== level.id &&
              buildingLevelElevation(spec, other.floor) + other.sillFeet < high + 1 &&
              buildingLevelElevation(spec, other.floor) + other.sillFeet + other.heightFeet >
                low - 1
          )
        )
          continue;
        const margin = spec.kind === 'turret' ? 3 : 1;
        if (
          widthFeet < 0.5 ||
          height < 0.5 ||
          u * span - widthFeet / 2 < margin ||
          u * span + widthFeet / 2 > span - margin
        )
          continue;
        const entry = buildingEntryDoor(spec);
        if (
          !level.id &&
          side === 'south' &&
          Math.abs(u - entry.u) * span < (widthFeet + entry.widthFeet) / 2 + 1
        )
          continue;
        if (!clearLanding(spec, window)) continue;
        result.push(window);
      }
    }
  }
  return result;
}

export function buildingWindows(spec) {
  if (!spec.building) return [];
  const { length, width } = buildingDimensions(spec);
  const native = getHearthfoldVillageSupport(spec);
  if (native?.nativeInterior)
    return native.sourceWindows.map((window, index) => ({
      id: `native-${index}`,
      floor: window.floor,
      side: window.side,
      u:
        0.5 +
        (window[['north', 'south'].includes(window.side) ? 'x' : 'z'] * 10) /
          3 /
          (['north', 'south'].includes(window.side) ? length : width),
      widthFeet: (window.width * 10) / 3,
      heightFeet: (window.height * 10) / 3,
      sillFeet: (window.sill * 10) / 3 - buildingLevelElevation(spec, window.floor),
    }));
  const windows = new Map();
  const layout = spec.building.windowLayout;
  if (spec.building.autoWindows && layout)
    for (const window of composedWindows(spec, layout)) windows.set(window.id, window);
  else if (spec.building.autoWindows)
    for (const { id: floor } of buildingLevels(spec, { includeDeck: false }))
      for (const side of BUILDING_SIDES) {
        const span = ['north', 'south'].includes(side) ? length : width;
        const count = spec.kind === 'turret' ? 1 : Math.min(4, Math.max(1, Math.floor(span / 10)));
        for (let slot = 0; slot < count; slot++) {
          const window = {
            id: `f${floor}-${side}-${slot}`,
            floor,
            side,
            u: (slot + 0.5) / count,
            widthFeet: 5,
            heightFeet: 5,
            sillFeet: 2,
          };
          const entry = buildingEntryDoor(spec);
          if (
            !floor &&
            side === 'south' &&
            Math.abs(window.u - entry.u) * span < (window.widthFeet + entry.widthFeet) / 2 + 1
          )
            continue;
          if (!clearLanding(spec, window)) continue;
          windows.set(window.id, window);
        }
      }
  const manualIds = new Set(spec.building.windows.map((window) => window.id));
  for (const window of spec.building.windows) {
    const span = ['north', 'south'].includes(window.side) ? length : width;
    for (const [id, other] of windows)
      if (
        id !== window.id &&
        !manualIds.has(id) &&
        windowVerticalOverlap(other, window, spec) &&
        other.side === window.side &&
        Math.abs(other.u - window.u) * span < (other.widthFeet + window.widthFeet) / 2 - EPSILON
      )
        windows.delete(id);
    windows.set(window.id, { ...window });
  }
  for (const id of spec.building.removedWindows) windows.delete(id);
  return [...windows.values()].filter(
    (window) =>
      manualIds.has(window.id) ||
      !spec.building.balconies.some(
        (balcony) =>
          buildingLevelElevation(spec, window.floor) + window.sillFeet <
            buildingLevelElevation(spec, balcony.floor) + 8 &&
          buildingLevelElevation(spec, window.floor) + window.sillFeet + window.heightFeet >
            buildingLevelElevation(spec, balcony.floor) &&
          balcony.side === window.side &&
          Math.abs(window.u - balcony.u) *
            (['north', 'south'].includes(window.side) ? length : width) <
            (window.widthFeet + 5) / 2 + 1
      )
  );
}

export function windowVerticalOverlap(a, b, spec = null) {
  const low = (window) =>
    (spec ? buildingLevelElevation(spec, window.floor) : window.floor * 10) + window.sillFeet;
  return low(a) < low(b) + b.heightFeet - EPSILON && low(b) < low(a) + a.heightFeet - EPSILON;
}

export function buildingWindowSections(spec, window) {
  const bottom = buildingLevelElevation(spec, window.floor) + window.sillFeet,
    top = bottom + window.heightFeet;
  const sections = [];
  for (const level of buildingLevels(spec, { includeDeck: false })) {
    const floor = level.id;
    const min = Math.max(bottom, level.elevationFeet),
      max = Math.min(top, level.elevationFeet + buildingLevelHeight(spec, floor) - 0.5);
    if (max - min > EPSILON) sections.push({ floor, bottomFeet: min, topFeet: max });
  }
  return sections;
}

export function buildingWallPoint(spec, side, u, offset = 0, y = 0) {
  const { length, width } = buildingDimensions(spec);
  const groundWidth =
    isHearthfoldJettyBuilding(spec) && Math.abs(y) < EPSILON ? width - 20 / 3 : width;
  return side === 'north'
    ? { x: (u - 0.5) * length, y, z: -groundWidth / 2 - offset }
    : side === 'south'
      ? { x: (u - 0.5) * length, y, z: groundWidth / 2 + offset }
      : side === 'west'
        ? { x: -length / 2 - offset, y, z: (u - 0.5) * width }
        : { x: length / 2 + offset, y, z: (u - 0.5) * width };
}

const ENTRY_DOOR = Object.freeze({
  side: 'south',
  u: 0.5,
  floor: 0,
  widthFeet: 5,
  sillFeet: 0,
  heightFeet: 8,
});

export function buildingEntryDoor(spec) {
  return spec.building?.entryDoor ? { ...ENTRY_DOOR, ...spec.building.entryDoor } : ENTRY_DOOR;
}

export function buildingExteriorDoors(spec) {
  const primary = buildingEntryDoor(spec);
  return [
    { ...primary, id: 'main' },
    ...(getHearthfoldVillageSupport(spec)?.extraDoors ?? []).map((door) => ({
      ...primary,
      ...door,
    })),
  ];
}

export function buildingExteriorDoor(spec, id = 'main') {
  const door = buildingExteriorDoors(spec).find((entry) => entry.id === id);
  if (!door) throw new Error('Choose an existing building entrance');
  return door;
}

export function buildingExteriorDoorLocalPoint(spec, id = 'main', offsetFeet = 0) {
  const entry = buildingExteriorDoor(spec, id);
  const profile = getHearthfoldVillageSupport(spec);
  // The singular legacy override positions only the leaf, not its saved passage plane.
  const authored = profile?.sourceDoorPositions?.[entry.id];
  const elevation = buildingLevelElevation(spec, entry.floor);
  if (!authored) return buildingWallPoint(spec, entry.side, entry.u, offsetFeet, elevation);
  const point = {
    x: ((authored.x - profile.origin.x) * 10) / 3,
    y:
      elevation +
      (authored.y === undefined ? 0 : ((authored.y - (profile.floorMetres ?? 0)) * 10) / 3),
    z: ((authored.z - profile.origin.z) * 10) / 3,
  };
  const axis = ['north', 'south'].includes(entry.side) ? 'z' : 'x';
  point[axis] += (['south', 'east'].includes(entry.side) ? 1 : -1) * offsetFeet;
  return point;
}

function balconyDoorOpening({ side, u, floor }) {
  return { ...ENTRY_DOOR, side, u, floor };
}

export function buildingWallApertures(spec) {
  return [
    ...buildingExteriorDoors(spec),
    ...buildingWindows(spec),
    ...(spec.building?.balconies ?? []).map(balconyDoorOpening),
  ].map(({ side, u, floor, widthFeet, sillFeet, heightFeet }) => {
    const bottom = buildingLevelElevation(spec, floor) + sillFeet;
    return { side, u, widthFeet, bottom, top: bottom + heightFeet };
  });
}

export function buildingLocalToFeet(spec, point) {
  const c = Math.cos(spec.angleRadians),
    s = Math.sin(spec.angleRadians);
  return {
    x: spec.xFeet + point.x * c - point.z * s,
    y: spec.baseFeet + point.y,
    z: spec.zFeet + point.x * s + point.z * c,
  };
}

export function buildingFeetToLocal(spec, point) {
  const c = Math.cos(spec.angleRadians),
    s = Math.sin(spec.angleRadians);
  const x = point.x - spec.xFeet,
    z = point.z - spec.zFeet;
  return { x: x * c + z * s, y: point.y - spec.baseFeet, z: -x * s + z * c };
}

function box(spec, suffix, min, max, operation = 'add', layerId = 'ground') {
  return {
    id: `${spec.id}-${suffix}`,
    operation,
    layerId,
    bounds: { min: { ...min }, max: { ...max } },
  };
}

function polyhedron(vertices, faces) {
  return { kind: 'polyhedron', vertices, faces };
}

function hearthfoldChapelVolumes(spec, porchBottomFeet) {
  const { length, width } = buildingDimensions(spec);
  const x = length / 2,
    z = width / 2,
    base = spec.baseFeet;
  const wallHalf = 4 / 3;
  const eave = base + 16,
    ridge = eave + spec.building.roofRiseFeet;
  const roofSpan = spec.building.roofRiseFeet / Math.tan((50 * Math.PI) / 180);
  const entry = buildingEntryDoor(spec);
  const center = (entry.u - 0.5) * length;
  const solid = (name, min, max, operation = 'add', layer = 'ground') =>
    box(spec, name, min, max, operation, layer);
  const roof = solid(
    'native-chapel-roof',
    { x: -x, y: eave, z: -roofSpan },
    { x, y: ridge, z: roofSpan },
    'add',
    'roof'
  );
  roof.shape = polyhedron(
    [
      { x: -x, y: eave, z: -roofSpan },
      { x, y: eave, z: -roofSpan },
      { x, y: eave, z: roofSpan },
      { x: -x, y: eave, z: roofSpan },
      { x: -x, y: ridge, z: 0 },
      { x, y: ridge, z: 0 },
    ],
    [
      [0, 1, 2, 3],
      [0, 4, 5, 1],
      [3, 2, 5, 4],
      [0, 3, 4],
      [1, 5, 2],
    ]
  );
  const result = [
    solid(
      'shell',
      { x: -x - wallHalf, y: base, z: -z - wallHalf },
      { x: x + wallHalf, y: eave, z: z + wallHalf }
    ),
    solid(
      'room',
      { x: -x + wallHalf, y: base, z: -z + wallHalf },
      { x: x - wallHalf, y: eave, z: z - wallHalf },
      'subtract'
    ),
    solid(
      'floor-surface',
      { x: -x + wallHalf, y: base - 0.1, z: -z + wallHalf },
      { x: x - wallHalf, y: base, z: z - wallHalf }
    ),
    solid(
      'entry-door',
      { x: center - entry.widthFeet / 2, y: base, z: z - wallHalf - 0.1 },
      { x: center + entry.widthFeet / 2, y: base + entry.heightFeet, z: z + wallHalf + 0.1 },
      'subtract'
    ),
    solid(
      'porch',
      { x: center - 5, y: porchBottomFeet, z: z - wallHalf },
      { x: center + 5, y: base, z: z + 3.6 }
    ),
    solid(
      'native-chapel-step-middle',
      { x: center - 5.5, y: porchBottomFeet, z: z + 3.6 },
      { x: center + 5.5, y: base - 0.24, z: z + 5.3 }
    ),
    solid(
      'native-chapel-step-outer',
      { x: center - 5.5, y: porchBottomFeet, z: z + 5.3 },
      { x: center + 5.5, y: base - 0.44, z: z + 6.7 }
    ),
    ...[-1, 1].map((side) =>
      solid(
        `native-chapel-rail-${side < 0 ? 'west' : 'east'}`,
        { x: center + (side < 0 ? -7.8 : 5.5), y: porchBottomFeet, z: z + 1.6 },
        { x: center + (side < 0 ? -5.5 : 7.8), y: porchBottomFeet + 2.6, z: z + 8.7 }
      )
    ),
    solid(
      'native-chapel-ceiling',
      { x: -x, y: eave - 0.5, z: -z },
      { x, y: eave, z },
      'add',
      'roof'
    ),
    roof,
  ];
  if (spec.building.interiorMode === 'separate')
    result.push(
      solid(
        'native-chapel-representation',
        { x: -x + wallHalf, y: base, z: -z + wallHalf },
        { x: x - wallHalf, y: eave, z: z - wallHalf }
      )
    );
  return result;
}

export function isHearthfoldNativeExtraVolume(id, structureId) {
  return (
    typeof id === 'string' &&
    typeof structureId === 'string' &&
    id.startsWith(`${structureId}-native-`)
  );
}

function hearthfoldTavernVolumes(spec, porchBottomFeet, porchTopFeet) {
  const { length, width } = buildingDimensions(spec);
  const x = length / 2,
    z = width / 2,
    base = spec.baseFeet,
    top = base + spec.heightFeet;
  const solid = (name, min, max, operation = 'add', layer = 'ground') =>
    box(spec, name, min, max, operation, layer);
  const entry = buildingEntryDoor(spec);
  const center = (entry.u - 0.5) * length;
  const mainRoof = solid(
    'native-tavern-roof-main',
    { x: -x, y: top, z: -z },
    { x, y: top + spec.building.roofRiseFeet, z: 0 },
    'add',
    'roof'
  );
  mainRoof.shape = polyhedron(
    [
      { x: -x, y: top, z: -z },
      { x, y: top, z: -z },
      { x, y: top, z: 0 },
      { x: -x, y: top, z: 0 },
      { x: -x, y: top + spec.building.roofRiseFeet, z: -z / 2 },
      { x, y: top + spec.building.roofRiseFeet, z: -z / 2 },
    ],
    [
      [0, 1, 2, 3],
      [0, 4, 5, 1],
      [3, 2, 5, 4],
      [0, 3, 4],
      [1, 5, 2],
    ]
  );
  const wingRoof = solid(
    'native-tavern-roof-wing',
    { x: -x, y: top, z: -z / 2 },
    { x: 0, y: top + spec.building.roofRiseFeet, z },
    'add',
    'roof'
  );
  wingRoof.shape = polyhedron(
    [
      { x: -x, y: top, z: -z / 2 },
      { x: 0, y: top, z: -z / 2 },
      { x: 0, y: top, z },
      { x: -x, y: top, z },
      { x: -x / 2, y: top + spec.building.roofRiseFeet, z: -z / 2 },
      { x: -x / 2, y: top + spec.building.roofRiseFeet, z },
    ],
    [
      [0, 1, 2, 3],
      [0, 4, 1],
      [3, 2, 5],
      [0, 3, 5, 4],
      [1, 4, 5, 2],
    ]
  );
  const result = [
    solid('shell', { x: -x, y: base, z: -z }, { x, y: top, z: 0 }),
    solid('native-tavern-wing-shell', { x: -x, y: base, z: 0 }, { x: 0, y: top, z }),
    solid('room', { x: -x + 1, y: base, z: -z + 1 }, { x: x - 1, y: top, z: -1 }, 'subtract'),
    solid(
      'native-tavern-wing-room',
      { x: -x + 1, y: base, z: 1 },
      { x: -1, y: top, z: z - 1 },
      'subtract'
    ),
    solid('native-tavern-join', { x: -x + 1, y: base, z: -1 }, { x: -1, y: top, z: 1 }, 'subtract'),
    solid('floor-surface', { x: -x + 1, y: base - 0.1, z: -z + 1 }, { x: x - 1, y: base, z: 0 }),
    solid(
      'native-tavern-wing-floor',
      { x: -x + 1, y: base - 0.1, z: 0 },
      { x: -1, y: base, z: z - 1 }
    ),
    solid(
      'entry-door',
      { x: center - entry.widthFeet / 2, y: base, z: z - 1.5 },
      { x: center + entry.widthFeet / 2, y: base + entry.heightFeet, z: z + 0.1 },
      'subtract'
    ),
    ...(spec.building.entranceStyle === 'level'
      ? []
      : [
          solid(
            'porch',
            { x: center - entry.widthFeet / 2, y: porchBottomFeet, z: z - 1 },
            { x: center + entry.widthFeet / 2, y: porchTopFeet, z: z + 3 }
          ),
        ]),
    solid(
      'native-tavern-ceiling-main',
      { x: -x, y: top - 0.5, z: -z },
      { x, y: top, z: 0 },
      'add',
      'roof'
    ),
    solid(
      'native-tavern-ceiling-wing',
      { x: -x, y: top - 0.5, z: 0 },
      { x: 0, y: top, z },
      'add',
      'roof'
    ),
    mainRoof,
    wingRoof,
  ];
  if (spec.building.interiorMode === 'separate')
    result.push(
      solid(
        'native-tavern-representation-main',
        { x: -x + 1, y: base, z: -z + 1 },
        { x: x - 1, y: top, z: 0 }
      ),
      solid(
        'native-tavern-representation-wing',
        { x: -x + 1, y: base, z: 0 },
        { x: -1, y: top, z: z - 1 }
      )
    );
  return result;
}

const smithyFeet = (metres) => (metres * 10) / 3;
export const HEARTHFOLD_SMITHY_FLOOR_RISE_FEET = smithyFeet(0.16);
export const HEARTHFOLD_SMITHY_ENTRIES = Object.freeze([
  Object.freeze({ id: 'entry', u: 2.3 / 7, widthFeet: smithyFeet(2.4) }),
  Object.freeze({ id: 'entry-east', u: 5.95 / 7, widthFeet: smithyFeet(0.6) }),
]);

export function isHearthfoldSmithyRenderedVolume(id, structureId) {
  if (typeof id !== 'string' || typeof structureId !== 'string') return false;
  const prefix = `${structureId}-`;
  if (!id.startsWith(prefix)) return false;
  const suffix = id.slice(prefix.length);
  return (
    ['shell', 'side-west', 'side-east', 'floor-surface', 'roof-shape'].includes(suffix) ||
    suffix.startsWith('post-') ||
    suffix.startsWith('fixture-')
  );
}

export function hearthfoldSmithyFixtures() {
  return [
    ['forge', [0.85, 0, -1.84], [2.75, 2.79, -0.52]],
    ['anvil', [-1.25, 0, -0.05], [-0.28, 0.97, 0.75]],
    ['workbench', [-2.77, 0, -1.77], [-1.22, 0.79, -1.13]],
    ['bellows', [0.07, 0, -1.66], [0.69, 0.72, -1.04]],
    ['grindstone', [1.39, 0, 1.05], [2.25, 1.18, 1.85]],
    ['sacks', [-2.87, 0, 0.79], [-1.89, 0.73, 1.72]],
    ['quench', [-2.716, 0, -0.452], [-1.303, 0.76, 0.466]],
  ].map(([id, min, max]) => ({
    id,
    bounds: {
      min: { x: smithyFeet(min[0]), y: smithyFeet(min[1]), z: smithyFeet(min[2]) },
      max: { x: smithyFeet(max[0]), y: smithyFeet(max[1]), z: smithyFeet(max[2]) },
    },
  }));
}

function hearthfoldSmithyVolumes(spec) {
  const y = (metres) => spec.baseFeet + smithyFeet(metres - 0.16);
  const add = (suffix, low, high, operation = 'add', layer = 'ground') =>
    box(
      spec,
      suffix,
      { x: smithyFeet(low[0]), y: y(low[1]), z: smithyFeet(low[2]) },
      { x: smithyFeet(high[0]), y: y(high[1]), z: smithyFeet(high[2]) },
      operation,
      layer
    );
  const sloped = (x0, x1, z0, z1, bottom0, bottom1, top0, top1) =>
    polyhedron(
      [
        [x0, bottom0, z0],
        [x1, bottom0, z0],
        [x1, bottom1, z1],
        [x0, bottom1, z1],
        [x0, top0, z0],
        [x1, top0, z0],
        [x1, top1, z1],
        [x0, top1, z1],
      ].map(([x, height, z]) => ({ x: smithyFeet(x), y: y(height), z: smithyFeet(z) })),
      [
        [0, 3, 2, 1],
        [4, 5, 6, 7],
        [0, 1, 5, 4],
        [1, 2, 6, 5],
        [2, 3, 7, 6],
        [3, 0, 4, 7],
      ]
    );
  const west = add('side-west', [-3.25, 0.16, -1.85], [-2.69, 4.33, 2.29]);
  west.shape = sloped(-3.25, -2.69, -1.85, 2.29, 0.16, 0.16, 4.33, 3.1);
  const result = [
    add('floor-surface', [-3.5, 0, -2.5], [3.5, 0.16, 2.5]),
    add('shell', [-3.2, 0.16, -2.4], [3.2, 4.53, -1.85]),
    west,
    add('side-east', [2.68, 0.16, -1.91], [3.26, 1.07, 1.21]),
    add('post-west', [-3.11, 0.16, 1.88], [-2.79, 2.82, 2.23]),
    add('post-middle', [0.39, 0.16, 1.84], [0.71, 2.82, 2.2]),
    add('post-east', [2.79, 0.16, 1.88], [3.11, 2.82, 2.22]),
  ];
  for (const entry of HEARTHFOLD_SMITHY_ENTRIES) {
    const center = (entry.u - 0.5) * spec.lengthFeet;
    result.push(
      box(
        spec,
        entry.id === 'entry' ? 'entry-door' : entry.id,
        { x: center - entry.widthFeet / 2, y: spec.baseFeet, z: smithyFeet(2.2) },
        { x: center + entry.widthFeet / 2, y: y(2.8), z: smithyFeet(2.6) },
        'subtract'
      )
    );
  }
  for (const window of buildingWindows(spec)) {
    const center = (window.u - 0.5) * spec.lengthFeet;
    result.push(
      box(
        spec,
        `window-${window.id}`,
        {
          x: center - window.widthFeet / 2,
          y: spec.baseFeet + window.sillFeet,
          z: -spec.widthFeet / 2 - 0.1,
        },
        {
          x: center + window.widthFeet / 2,
          y: spec.baseFeet + window.sillFeet + window.heightFeet,
          z: smithyFeet(-1.85) + 0.5,
        },
        'subtract'
      )
    );
  }
  for (const fixture of hearthfoldSmithyFixtures())
    result.push(
      box(
        spec,
        `fixture-${fixture.id}`,
        { ...fixture.bounds.min, y: fixture.bounds.min.y + spec.baseFeet },
        { ...fixture.bounds.max, y: fixture.bounds.max.y + spec.baseFeet }
      )
    );
  const roof = add('roof-shape', [-3.62, 2.71, -2.8], [3.62, 4.76, 2.88], 'add', 'roof');
  roof.shape = sloped(-3.62, 3.62, -2.8, 2.88, 4.6, 2.71, 4.76, 2.99);
  result.push(roof);
  return result;
}

export function buildingVolumes(
  spec,
  { porchBottomFeet = spec.baseFeet - 0.5, porchTopFeet = spec.baseFeet } = {}
) {
  if (getHearthfoldVillageSupport(spec)) return hearthfoldVillageSupportVolumes(spec, box);
  if (spec.kind === 'cellar') return cellarVolumes(spec);
  if (spec.appearance?.kit === HEARTHFOLD_SMITHY_VERSION) return hearthfoldSmithyVolumes(spec);
  if (spec.appearance?.kit === HEARTHFOLD_CHAPEL_VERSION)
    return hearthfoldChapelVolumes(spec, porchBottomFeet);
  if (spec.appearance?.kit === HEARTHFOLD_TAVERN_VERSION)
    return hearthfoldTavernVolumes(spec, porchBottomFeet, porchTopFeet);
  const { length, width } = buildingDimensions(spec),
    base = spec.baseFeet,
    top = base + spec.heightFeet;
  const min = { x: -length / 2, y: base, z: -width / 2 },
    max = { x: length / 2, y: top, z: width / 2 };
  const wall = box(spec, 'shell', min, max);
  const room = box(
    spec,
    'room',
    { x: min.x + 1, y: base, z: min.z + 1 },
    { x: max.x - 1, y: top, z: max.z - 1 },
    'subtract'
  );
  if (spec.kind === 'turret') {
    wall.shape = {
      kind: 'cylinder',
      axis: 'y',
      center: { x: 0, y: (base + top) / 2, z: 0 },
      radii: { x: length / 2, y: (top - base) / 2, z: width / 2 },
    };
    room.bounds = {
      min: { x: min.x + 2, y: base, z: min.z + 2 },
      max: { x: max.x - 2, y: top, z: max.z - 2 },
    };
    room.shape = {
      kind: 'cylinder',
      axis: 'y',
      center: { x: 0, y: (base + top) / 2, z: 0 },
      radii: { x: length / 2 - 2, y: (top - base) / 2, z: width / 2 - 2 },
    };
  }
  const result = [wall, room];
  if (spec.appearance) {
    const floor = box(
      spec,
      'floor-surface',
      { x: room.bounds.min.x, y: base - 0.1, z: room.bounds.min.z },
      { x: room.bounds.max.x, y: base, z: room.bounds.max.z }
    );
    if (spec.kind === 'turret')
      floor.shape = {
        kind: 'cylinder',
        axis: 'y',
        center: { x: 0, y: base - 0.05, z: 0 },
        radii: { x: length / 2 - 2, y: 0.05, z: width / 2 - 2 },
      };
    result.push(floor);
  }
  for (const hole of buildingLevels(spec, { includeDeck: false }).find((level) => level.id === 0)
    ?.openings || [])
    result.push(
      box(
        spec,
        `ground-opening-${hole.id}`,
        { x: hole.xFeet - length / 2, y: base - 0.51, z: hole.zFeet - width / 2 },
        {
          x: hole.xFeet + hole.lengthFeet - length / 2,
          y: base + 0.01,
          z: hole.zFeet + hole.widthFeet - width / 2,
        },
        'subtract'
      )
    );
  const cut = (
    id,
    { side, u, floor, widthFeet: apertureWidth, sillFeet: sill, heightFeet: height }
  ) => {
    const along = ['north', 'south'].includes(side) ? 'x' : 'z';
    const thin = along === 'x' ? 'z' : 'x';
    const elevation = buildingLevelElevation(spec, floor);
    const point = buildingWallPoint(spec, side, u, 0, elevation);
    let thickness = spec.kind === 'turret' ? 3 : 1.5;
    if (spec.kind === 'turret') {
      const radius = length / 2,
        inner = radius - 2;
      const edge = Math.abs(point[along]) + apertureWidth / 2;
      thickness = Math.max(
        thickness,
        radius - Math.sqrt(Math.max(0, inner * inner - edge * edge)) + 0.5
      );
    }
    const lo = { ...point, y: base + elevation + sill },
      hi = { ...point, y: base + elevation + sill + height };
    lo[along] -= apertureWidth / 2;
    hi[along] += apertureWidth / 2;
    const sign = ['east', 'south'].includes(side) ? 1 : -1;
    lo[thin] = Math.min(point[thin] + sign * 0.1, point[thin] - sign * thickness);
    hi[thin] = Math.max(point[thin] + sign * 0.1, point[thin] - sign * thickness);
    result.push(box(spec, id, lo, hi, 'subtract'));
  };
  const entry = buildingEntryDoor(spec);
  cut('entry-door', entry);
  const entryCenter = (entry.u - 0.5) * length;
  if (isHearthfoldJettyBuilding(spec)) {
    const inset = 10 / 3,
      lowerTop = base + 10,
      low = -width / 2 + inset,
      high = width / 2 - inset;
    for (const [name, z0, z1] of [
      ['north', -width / 2, low],
      ['south', high, width / 2],
    ]) {
      result.push(
        box(
          spec,
          `native-jetty-trim-${name}`,
          {
            x: -length / 2,
            y: spec.building.entranceStyle === 'level' ? base : base - 0.11,
            z: z0,
          },
          { x: length / 2, y: lowerTop, z: z1 },
          'subtract'
        )
      );
      result.push(
        box(
          spec,
          `native-jetty-deck-${name}`,
          { x: -length / 2, y: lowerTop - 0.5, z: z0 },
          { x: length / 2, y: lowerTop, z: z1 }
        )
      );
      const outer = 1.15;
      const beamMinZ = name === 'north' ? z0 - outer : z0;
      const beamMaxZ = name === 'south' ? z1 + outer : z1;
      result.push(
        box(
          spec,
          `native-jetty-beam-${name}`,
          { x: -length / 2, y: lowerTop - 4 / 3, z: beamMinZ },
          { x: length / 2, y: lowerTop, z: beamMaxZ }
        )
      );
      for (const [end, x] of [
        ['west', -length / 2],
        ['east', length / 2],
      ]) {
        result.push(
          box(
            spec,
            `native-jetty-bracket-${name}-${end}`,
            { x: x - 5 / 6, y: lowerTop - 3.55, z: name === 'north' ? beamMinZ : z0 + 0.4 },
            { x: x + 5 / 6, y: lowerTop + 0.15, z: name === 'north' ? z1 - 0.4 : beamMaxZ }
          )
        );
      }
    }
    result.push(
      box(
        spec,
        'native-jetty-wall-north',
        { x: -length / 2, y: base, z: low },
        { x: length / 2, y: lowerTop, z: low + 1 }
      )
    );
    for (const [name, x0, x1] of [
      ['left', -length / 2, entryCenter - entry.widthFeet / 2],
      ['right', entryCenter + entry.widthFeet / 2, length / 2],
    ])
      result.push(
        box(
          spec,
          `native-jetty-wall-south-${name}`,
          { x: x0, y: base, z: high - 1 },
          { x: x1, y: lowerTop, z: high }
        )
      );
    result.push(
      box(
        spec,
        'native-jetty-wall-lintel',
        { x: entryCenter - entry.widthFeet / 2, y: base + entry.heightFeet, z: high - 1 },
        { x: entryCenter + entry.widthFeet / 2, y: lowerTop, z: high }
      )
    );
  }
  const entryWallZ = isHearthfoldJettyBuilding(spec) ? width / 2 - 10 / 3 : width / 2;
  if (spec.building.entranceStyle !== 'level')
    result.push(
      box(
        spec,
        'porch',
        { x: entryCenter - entry.widthFeet / 2, y: porchBottomFeet, z: entryWallZ - 1 },
        { x: entryCenter + entry.widthFeet / 2, y: porchTopFeet, z: entryWallZ + 3 }
      )
    );
  for (const window of buildingWindows(spec)) cut(`window-${window.id}`, window);
  for (const balcony of spec.building.balconies) {
    cut(`balcony-${balcony.id}-door`, balconyDoorOpening(balcony));
    const along = ['north', 'south'].includes(balcony.side) ? 'x' : 'z',
      thin = along === 'x' ? 'z' : 'x';
    const sign = ['east', 'south'].includes(balcony.side) ? 1 : -1;
    const point = buildingWallPoint(
      spec,
      balcony.side,
      balcony.u,
      0,
      buildingLevelElevation(spec, balcony.floor)
    );
    const low = { ...point, y: base + point.y - 0.5 },
      high = { ...point, y: base + point.y };
    low[along] -= balcony.widthFeet / 2;
    high[along] += balcony.widthFeet / 2;
    const a = point[thin] - sign,
      b = point[thin] + sign * balcony.depthFeet;
    low[thin] = Math.min(a, b);
    high[thin] = Math.max(a, b);
    result.push(box(spec, `balcony-${balcony.id}-deck`, low, high, 'add', 'balcony'));
    const rail = (suffix, lo, hi) =>
      result.push(
        box(
          spec,
          `balcony-${balcony.id}-${suffix}`,
          { ...lo, y: high.y },
          { ...hi, y: high.y + 3 },
          'add',
          'balcony'
        )
      );
    const outside = point[thin] + sign * balcony.depthFeet;
    rail('outer-rail', { ...low, [thin]: outside - 0.25 }, { ...high, [thin]: outside + 0.25 });
    rail('left-rail', low, { ...high, [along]: low[along] + 0.5 });
    rail('right-rail', { ...low, [along]: high[along] - 0.5 }, high);
  }
  if (spec.building.interiorMode === 'separate') {
    const inset = isHearthfoldJettyBuilding(spec) ? 10 / 3 : 0;
    result.push(
      box(
        spec,
        'native-representation-block',
        { x: min.x + 1, y: base, z: min.z + inset + 1 },
        { x: max.x - 1, y: top, z: max.z - inset - 1 }
      )
    );
  }
  const { roof, roofRiseFeet: rise } = spec.building;
  if (roof === 'battlement') {
    if (spec.kind === 'turret')
      result.push(
        ...createRoundTowerVolumes({
          id: spec.id,
          bounds: { min, max },
        })
          .filter((volume) => volume.id.includes('-parapet') || volume.id.includes('-merlon'))
          .map((volume) => ({ ...volume, layerId: 'castle' }))
      );
    else {
      for (const side of BUILDING_SIDES) {
        const along = ['north', 'south'].includes(side) ? 'x' : 'z',
          thin = along === 'x' ? 'z' : 'x';
        const face = ['north', 'west'].includes(side) ? min[thin] : max[thin] - 1;
        const low = { ...min, y: top, [thin]: face },
          high = { ...max, y: top + 1.5, [thin]: face + 1 };
        result.push(box(spec, `${side}-parapet`, low, high, 'add', 'castle'));
        let index = 0;
        for (let start = min[along]; start < max[along]; start += 5)
          result.push(
            box(
              spec,
              `${side}-merlon-${index++}`,
              { ...low, y: top + 1.5, [along]: start },
              { ...high, y: top + 3, [along]: Math.min(start + 2.5, max[along]) },
              'add',
              'castle'
            )
          );
      }
    }
    return result;
  }
  if (roof !== 'none') {
    const ceiling = box(
      spec,
      roof === 'flat' ? 'roof' : 'roof-ceiling',
      { ...min, y: top - 0.5 },
      { ...max, y: top },
      'add',
      'roof'
    );
    if (spec.kind === 'turret')
      ceiling.shape = {
        kind: 'cylinder',
        axis: 'y',
        center: { x: 0, y: top - 0.25, z: 0 },
        radii: { x: length / 2, y: 0.25, z: width / 2 },
      };
    result.push(ceiling);
    if (roof !== 'flat') {
      const roofVolume = box(
        spec,
        'roof-shape',
        { ...min, y: top },
        { ...max, y: top + rise },
        'add',
        'roof'
      );
      const points = [
        { x: min.x, y: top, z: min.z },
        { x: max.x, y: top, z: min.z },
        { x: max.x, y: top, z: max.z },
        { x: min.x, y: top, z: max.z },
      ];
      if (roof === 'gable') {
        points.push({ x: min.x, y: top + rise, z: 0 }, { x: max.x, y: top + rise, z: 0 });
        roofVolume.shape = polyhedron(points, [
          [0, 1, 2, 3],
          [0, 4, 5, 1],
          [3, 2, 5, 4],
          [0, 3, 4],
          [1, 5, 2],
        ]);
      } else if (roof === 'hipped' && Math.abs(length - width) > EPSILON) {
        const longX = length > width,
          ridge = Math.abs(length - width) / 2;
        points.push(
          { x: longX ? -ridge : 0, y: top + rise, z: longX ? 0 : -ridge },
          { x: longX ? ridge : 0, y: top + rise, z: longX ? 0 : ridge }
        );
        roofVolume.shape = polyhedron(
          points,
          longX
            ? [
                [0, 1, 2, 3],
                [0, 4, 5, 1],
                [3, 2, 5, 4],
                [0, 3, 4],
                [1, 5, 2],
              ]
            : [
                [0, 1, 2, 3],
                [0, 4, 1],
                [3, 2, 5],
                [0, 3, 5, 4],
                [1, 4, 5, 2],
              ]
        );
      } else if (roof === 'hipped' || (roof === 'conical' && spec.kind === 'building')) {
        points.push({ x: 0, y: top + rise, z: 0 });
        roofVolume.shape = polyhedron(points, [
          [0, 1, 2, 3],
          [0, 4, 1],
          [1, 4, 2],
          [2, 4, 3],
          [3, 4, 0],
        ]);
      } else if (roof === 'conical') {
        const vertices = Array.from({ length: 16 }, (_, i) => ({
          x: (length / 2) * Math.cos(((i - 0.5) * Math.PI) / 8),
          y: top,
          z: (width / 2) * Math.sin(((i - 0.5) * Math.PI) / 8),
        }));
        vertices.push({ x: 0, y: top + rise, z: 0 });
        roofVolume.shape = polyhedron(vertices, [
          Array.from({ length: 16 }, (_, i) => i),
          ...vertices.slice(0, 16).map((_, i) => [i, 16, (i + 1) % 16]),
        ]);
      } else if (spec.kind === 'building') {
        const vertices = [...points],
          faces = [[0, 1, 2, 3]],
          rings = 6;
        for (let ring = 1; ring < rings; ring++) {
          const angle = (ring * Math.PI) / (rings * 2),
            scale = Math.cos(angle);
          for (const corner of points)
            vertices.push({
              x: corner.x * scale,
              y: top + rise * Math.sin(angle),
              z: corner.z * scale,
            });
          for (let side = 0; side < 4; side++) {
            const low = (ring - 1) * 4,
              high = ring * 4,
              next = (side + 1) % 4;
            faces.push([low + side, low + next, high + next, high + side]);
          }
        }
        const apex = vertices.length;
        vertices.push({ x: 0, y: top + rise, z: 0 });
        for (let side = 0; side < 4; side++)
          faces.push([(rings - 1) * 4 + side, apex, (rings - 1) * 4 + ((side + 1) % 4)]);
        roofVolume.shape = polyhedron(vertices, faces);
      } else
        roofVolume.shape = {
          kind: 'ellipsoid',
          center: { x: 0, y: top, z: 0 },
          radii: { x: length / 2, y: rise, z: width / 2 },
        };
      result.push(roofVolume);
    }
  }
  return result;
}

export function cellarAccessLayout(spec) {
  const top = buildingLevels(spec).at(-1),
    access = spec.building.access;
  const { length, width } = buildingDimensions(spec);
  const x = length / 2 + access.xFeet,
    z = width / 2 + access.zFeet;
  const rise = -top.elevationFeet;
  if (access.kind === 'ladder')
    return {
      riseFeet: rise,
      entry: { x, y: 0, z },
      exit: { x: x + 5, y: 0, z },
      path: [{ x, y: rise, z }],
      hole: { min: { x: x - 2.5, y: -1000, z: z - 2.5 }, max: { x: x + 2.5, y: 1000, z: z + 2.5 } },
      steps: [],
    };
  const raw = buildingStairs(spec, rise),
    dx = x - raw.exit.x,
    dz = z - raw.exit.z;
  const move = (point) => ({ ...point, x: point.x + dx, z: point.z + dz });
  const layout = {
    ...raw,
    riseFeet: rise,
    entry: move(raw.entry),
    exit: move(raw.exit),
    path: raw.path.map(move),
    hole: { min: move(raw.hole.min), max: move(raw.hole.max) },
    steps: raw.steps.map((step) => ({
      ...step,
      bounds: { min: move(step.bounds.min), max: move(step.bounds.max) },
    })),
  };
  const points = [
    layout.entry,
    layout.exit,
    ...layout.steps.flatMap((step) => [step.bounds.min, step.bounds.max]),
  ];
  if (points.some((p) => p.x < 0.5 || p.z < 0.5 || p.x > length - 0.5 || p.z > width - 0.5))
    throw new Error(
      'The cellar stairs need more room beside the access point; resize or move the access'
    );
  return layout;
}

function cellarVolumes(spec) {
  const { length, width } = buildingDimensions(spec),
    base = spec.baseFeet,
    bottom = base - spec.heightFeet;
  const min = { x: -length / 2, y: bottom, z: -width / 2 },
    max = { x: length / 2, y: base - 0.5, z: width / 2 };
  const result = [
    box(spec, 'lining', min, max, 'add', 'cave'),
    box(
      spec,
      'excavation',
      { x: min.x + 1, y: bottom, z: min.z + 1 },
      { x: max.x - 1, y: base - 0.5, z: max.z - 1 },
      'subtract',
      'cave'
    ),
  ];
  const access = spec.building.access;
  if (access?.kind !== 'none') {
    const layout = cellarAccessLayout(spec),
      hole = layout.hole;
    result.push(
      box(
        spec,
        'access-opening',
        { x: hole.min.x - length / 2, y: base - 0.5, z: hole.min.z - width / 2 },
        { x: hole.max.x - length / 2, y: base + 0.01, z: hole.max.z - width / 2 },
        'subtract',
        'cave'
      )
    );
    if (access.kind === 'ladder') {
      const x = access.xFeet + 1.5,
        z = access.zFeet,
        y = base + buildingLevels(spec).at(-1).elevationFeet;
      for (const sign of [-1, 1])
        result.push(
          box(
            spec,
            `ladder-rail-${sign}`,
            { x: x - 0.12, y, z: z + sign * 1.5 - 0.12 },
            { x: x + 0.12, y: base + 2, z: z + sign * 1.5 + 0.12 },
            'add',
            'cave'
          )
        );
      for (let rung = 0; rung < base - y; rung++)
        result.push(
          box(
            spec,
            `ladder-rung-${rung}`,
            { x: x - 0.12, y: y + rung, z: z - 1.5 },
            { x: x + 0.12, y: y + rung + 0.15, z: z + 1.5 },
            'add',
            'cave'
          )
        );
    }
  }
  return result;
}

export function buildingIdentity(ownerId, structureId) {
  const hash = (text) => {
    let value = 2166136261;
    for (const c of text) value = Math.imul(value ^ c.charCodeAt(0), 16777619) >>> 0;
    return value.toString(16);
  };
  return `building-${hash(ownerId)}-${hash(structureId)}`;
}

export function buildingFloorId(ownerId, structureId, floor) {
  return `${buildingIdentity(ownerId, structureId)}-floor-${floor}`;
}
import { createRoundTowerVolumes } from './StructureShapes.js';
import { createSeededRNG } from '../utils/SeededRNG.js';
