import { getConstructionAppearance } from '../../config/biome/ConstructionPalettes.js';
import { HEARTHFOLD_GATEHOUSE_ROOF as GATEHOUSE_ROOF } from '../../config/assets/HearthfoldGatehouseRoof.js';
import {
  HEARTHFOLD_BAKERY_KIT,
  HEARTHFOLD_BARN_KIT,
  HEARTHFOLD_CARPENTER_KIT,
  HEARTHFOLD_CHAPEL_KIT,
  HEARTHFOLD_COTTAGE_KIT,
  HEARTHFOLD_DECOR_KIT,
  HEARTHFOLD_LOG_HOME_KIT,
  HEARTHFOLD_TOWNHOUSE_KIT,
  HEARTHFOLD_VILLAGE_SHOP_KIT,
} from '../../config/assets/HearthfoldAssets.js';
import {
  HEARTHFOLD_VILLAGE_KIT as K,
  HEARTHFOLD_CARGO_PLANKS,
  HEARTHFOLD_VILLAGE_SUPPORT,
  getHearthfoldVillageSupport,
  hearthfoldVillageNativeLevels,
  HEARTHFOLD_VILLAGE_WINDOW_VARIANTS,
} from '../../config/assets/HearthfoldVillageAssets.js';
import { buildingLevelElevation, buildingLocalToFeet } from '../BuildingModel.js';
import { hearthfoldAuthoredPlacement } from './HearthfoldPlacements.js';
import { createSeededRNG, hash32, rngInt } from '../../utils/SeededRNG.js';

const feet = (metres) => (metres * 10) / 3;
const near = (a, b) => Number.isFinite(a) && Math.abs(a - b) < 1e-6;
const C = HEARTHFOLD_COTTAGE_KIT;
const L = HEARTHFOLD_LOG_HOME_KIT;
const T = HEARTHFOLD_CHAPEL_KIT;
const S = HEARTHFOLD_VILLAGE_SHOP_KIT;

export function createHearthfoldVillageSupport(
  kind,
  { id, xFeet, zFeet, baseFeet, angleRadians = 0 }
) {
  const profile = HEARTHFOLD_VILLAGE_SUPPORT[kind];
  if (!profile) throw new Error('Choose an approved village-support design');
  const levels = profile.storeys
    ? Array.from({ length: profile.storeys }, (_, id) => ({
        id,
        elevationFeet: profile.levelElevationsFeet?.[id] ?? id * 10,
        openings: [],
      }))
    : [
        { id: 0, elevationFeet: 0, openings: [] },
        ...hearthfoldVillageNativeLevels({ appearance: { kit: profile.version } }),
      ];
  return {
    id,
    kind: 'building',
    name: profile.name,
    source: 'generated',
    xFeet,
    zFeet,
    baseFeet: baseFeet ?? feet(profile.floorMetres ?? 0),
    angleRadians,
    lengthFeet: feet(profile.length),
    widthFeet: feet(profile.width),
    heightFeet: profile.heightFeet,
    appearance: { ...getConstructionAppearance('town'), kit: profile.version },
    building: {
      version: 3,
      levels,
      nextLevelId: levels.length,
      roof: ['storehouse', 'shrine'].includes(kind) ? 'gable' : 'none',
      roofRiseFeet: 5,
      autoWindows: false,
      stairs: false,
      interiorMode: profile.mode,
      ...((profile.mode === 'separate' || profile.nativeInterior) && !profile.floorMetres
        ? { entranceStyle: 'level' }
        : {}),
      ...(profile.doorU !== undefined
        ? {
            entryDoor: {
              ...(profile.doorSide ? { side: profile.doorSide } : {}),
              u: profile.doorU,
              widthFeet: feet(profile.doorWidth),
              heightFeet: profile.doorHeight,
            },
          }
        : {}),
    },
  };
}

export function validateHearthfoldVillageSupport(spec) {
  const profile = getHearthfoldVillageSupport(spec);
  if (!profile) return;
  const building = spec.building;
  const expected = createHearthfoldVillageSupport(
    Object.keys(HEARTHFOLD_VILLAGE_SUPPORT).find(
      (kind) => HEARTHFOLD_VILLAGE_SUPPORT[kind] === profile
    ),
    spec
  );
  const entry = expected.building.entryDoor;
  if (
    spec.kind !== 'building' ||
    spec.style !== 'plain' ||
    spec.ruined ||
    spec.opening ||
    spec.appearance.facadeModelKey !== undefined ||
    spec.appearance.roofModelKey !== undefined ||
    !near(spec.lengthFeet, expected.lengthFeet) ||
    !near(spec.widthFeet, expected.widthFeet) ||
    !near(spec.heightFeet, expected.heightFeet) ||
    !building ||
    building.version !== 3 ||
    building.interiorMode !== profile.mode ||
    building.entranceStyle !== expected.building.entranceStyle ||
    building.roof !== expected.building.roof ||
    !near(building.roofRiseFeet, 5) ||
    building.autoWindows ||
    building.stairs ||
    building.windows.length ||
    building.balconies.length ||
    building.levels.length !== expected.building.levels.length ||
    expected.building.levels.some(
      (level, index) =>
        building.levels[index]?.id !== level.id ||
        !near(building.levels[index]?.elevationFeet, level.elevationFeet) ||
        building.levels[index]?.openings.length
    ) ||
    (entry
      ? Object.entries(entry).some(([key, value]) =>
          typeof value === 'number'
            ? !near(building.entryDoor?.[key], value)
            : building.entryDoor?.[key] !== value
        )
      : building.entryDoor !== undefined)
  )
    throw new Error('The approved village-support design requires its source footprint and access');
}

export function hearthfoldVillageModules(spec, { interior = false, floor = 0 } = {}) {
  const profile = getHearthfoldVillageSupport(spec);
  if (!profile) throw new Error('Choose an approved village-support design');
  const parts = [];
  const add = (modelKey, x = 0, y = 0, z = 0, angleRadians = 0, layer = 'ground') =>
    parts.push({
      modelKey,
      layer,
      side: null,
      positionFeet: {
        x: feet(x - profile.origin.x),
        y: feet(y - (interior ? (profile.deckMetres ?? 0) : (profile.floorMetres ?? 0))),
        z: feet(z - profile.origin.z),
      },
      angleRadians,
    });
  if (interior && profile.nativeInterior) {
    if (floor !== 0) throw new Error('This native workshop has one playing floor');
    for (const part of profile.sourceModules)
      if (part.layer !== 'roof') add(part.modelKey, ...part.position, part.angle, part.layer);
    return parts;
  }
  if (interior) {
    if (floor !== 1 || !profile.deckMetres)
      throw new Error('This design uses a purpose-made connected ground interior');
    add(profile === HEARTHFOLD_VILLAGE_SUPPORT.watch ? K.watchRoofless : K.lookoutRoofless);
    return parts;
  }
  if (profile.sourceModules) {
    if (interior) throw new Error('City residences use their connected furnished floor plans');
    for (const part of profile.sourceModules)
      if (
        spec.building.nativeRoofAccess === GATEHOUSE_ROOF.version &&
        part.modelKey === GATEHOUSE_ROOF.modelKey
      ) {
        add(GATEHOUSE_ROOF.baseModelKey, ...part.position, part.angle, part.layer);
        add(GATEHOUSE_ROOF.roofModelKey, ...part.position, part.angle, 'roof');
      } else add(part.modelKey, ...part.position, part.angle, part.layer);
  } else if (profile.sourceShell) {
    add(profile.sourceShell);
    add(profile.sourceRoof, 0, 0, 0, 0, 'roof');
    if (profile.sourceMotion) add(profile.sourceMotion);
  } else if (profile === HEARTHFOLD_VILLAGE_SUPPORT.storehouse) {
    const run = (x, z, dx, dz, length) => {
      const angle = Math.atan2(-dz, dx);
      for (let distance = 0; distance < length; distance += 2) {
        add(HEARTHFOLD_BARN_KIT.wall, x + dx * distance, 0, z + dz * distance, angle);
        add(C.foundation, x + dx * distance, -0.5, z + dz * distance, angle);
      }
    };
    run(6, -2, -1, 0, 12);
    run(6, 2, 0, -1, 4);
    run(-6, -2, 0, 1, 4);
    run(-6, 2, 1, 0, 4);
    run(2, 2, 1, 0, 4);
    run(2, 8, 0, -1, 6);
    run(-2, 2, 0, 1, 6);
    add(K.cargoDoor, -2, 0, 8);
    add(K.hoist, 0.1, 4.25, 8.05);
    for (let x = -6; x < 6; x += 2) {
      add(x === -2 ? K.cargoMainWest : x === 0 ? K.cargoMainEast : L.roofEave, x, 3, 2, 0, 'roof');
      add(L.roofEave, x + 2, 3, -2, Math.PI, 'roof');
      add(L.roofRidge, x, 5, 0, 0, 'roof');
    }
    for (const x of [-6, 6]) {
      add(
        HEARTHFOLD_CARPENTER_KIT.gable,
        x,
        3,
        x < 0 ? -2 : 2,
        x < 0 ? -Math.PI / 2 : Math.PI / 2,
        'roof'
      );
      add(L.roofVergeEave, x, 3, 2, 0, 'roof');
      add(L.roofVergeEave, x, 3, -2, Math.PI, 'roof');
    }
    for (let z = 8; z > 0; z -= 2) {
      add(z === 2 ? K.cargoHeadEast : L.roofEave, 2, 3, z, Math.PI / 2, 'roof');
      add(z === 2 ? K.cargoHeadWest : L.roofEave, -2, 3, z - 2, -Math.PI / 2, 'roof');
      add(z === 2 ? K.cargoRidge : L.roofRidge, 0, 5, z, Math.PI / 2, 'roof');
    }
    add(HEARTHFOLD_CARPENTER_KIT.gable, -2, 3, 8, 0, 'roof');
    add(L.roofVergeEave, 2, 3, 8, Math.PI / 2, 'roof');
    add(L.roofVergeEave, -2, 3, 8, -Math.PI / 2, 'roof');
  } else if (profile === HEARTHFOLD_VILLAGE_SUPPORT.covered) {
    add(K.rotundaBase);
    add(K.rotundaRoof, 0, 0, 0, 0, 'roof');
  } else if (profile === HEARTHFOLD_VILLAGE_SUPPORT.shrine) {
    add(T.floor, 0, 0, -2);
    add(T.floor, 0, 0, 2);
    add(T.doorWall, 0, 0, 4);
    add(T.windowWall, 0, 0, -4, Math.PI);
    add(T.gableWall, -2, 0, 0, -Math.PI / 2);
    add(T.gableRoof, -2, 0, 0, -Math.PI / 2, 'roof');
    add(T.roof, 0, 4.8, 0, 0, 'roof');
    add(K.apseWall, 2, 0, 0, Math.PI / 2);
    add(K.apseRoof, 2, 0, 0, Math.PI / 2, 'roof');
    add(K.apseShoulderNorth, 2, 0, -2, Math.PI / 2);
    add(K.apseShoulderSouth, 2, 0, 2, Math.PI / 2);
    add(K.apseJoiningGable, 2, 0, 0, Math.PI / 2, 'roof');
  } else if (profile === HEARTHFOLD_VILLAGE_SUPPORT.wayside) add(K.cairn);
  else if (profile === HEARTHFOLD_VILLAGE_SUPPORT.watch) {
    add(K.watchRoofless);
    add(K.watchRoof, 0, 0, 0, 0, 'roof');
  } else if (profile === HEARTHFOLD_VILLAGE_SUPPORT.lookout) {
    add(K.lookoutRoofless);
    add(K.lookoutRoof, 0, 0, 0, 0, 'roof');
  } else {
    add(K.gateFrame);
    add(K.palisade, -4);
    add(K.palisade, 4);
    add(K.canopy, -4.2, 0, -2.95);
  }
  return parts;
}

export function hearthfoldStorehouseFloor(map, area) {
  const rowDepth = feet(0.25);
  const quarterLength = feet(0.5);
  const placements = [];
  const random = createSeededRNG(map.terrain.seed, hash32('storehouse-planks'));
  let previousPhase = 0;
  let course = 0;
  if (!Array.isArray(area.shape?.parts))
    throw new Error('Storehouse planks need rectangular floor areas');
  for (const part of area.shape.parts) {
    const rows = Math.round(part.depthFeet / rowDepth);
    const quarters = Math.round(part.widthFeet / quarterLength);
    if (
      part.kind !== 'rectangle' ||
      rows < 1 ||
      quarters < 1 ||
      ![part.xFeet, part.zFeet, part.widthFeet, part.depthFeet].every(Number.isFinite) ||
      Math.abs(rows * rowDepth - part.depthFeet) > 1e-6 ||
      Math.abs(quarters * quarterLength - part.widthFeet) > 1e-6
    )
      throw new Error('Storehouse planks need source-aligned rectangular floor areas');
    for (let row = 0; row < rows; row++, course++) {
      const phase =
        (previousPhase + 1 + (hash32(`${map.terrain.seed}:plank-course:${course}`) % 3)) % 4;
      previousPhase = phase;
      let remaining = quarters;
      let x = part.xFeet;
      let piece = 0;
      while (remaining > 0) {
        const length = Math.min(piece === 0 && phase ? phase : 4, remaining);
        const variant = rngInt(random, 16);
        const reversed = (variant & 8) !== 0;
        placements.push(
          hearthfoldAuthoredPlacement(
            map,
            HEARTHFOLD_CARGO_PLANKS[variant % 8][length - 1],
            {
              x: x + (reversed ? length * quarterLength : 0),
              y: 0.01,
              z: part.zFeet + row * rowDepth + (reversed ? 0 : rowDepth),
            },
            reversed ? Math.PI : 0,
            'path'
          )
        );
        x += length * quarterLength;
        remaining -= length;
        piece++;
      }
    }
  }
  return placements;
}

export function hearthfoldVillageYardFurniture(spec, map) {
  const profile = getHearthfoldVillageSupport(spec);
  if (!profile) return [];
  const placements = [];
  const add = (key, x, z, angle = 0, y = 0) => {
    const point = buildingLocalToFeet(spec, {
      x: feet(x - profile.origin.x),
      y: feet(y - (profile.floorMetres ?? 0)),
      z: feet(z - profile.origin.z),
    });
    placements.push(
      hearthfoldAuthoredPlacement(map, key, point, angle - spec.angleRadians, 'structure')
    );
  };
  if (profile === HEARTHFOLD_VILLAGE_SUPPORT.storehouse) {
    add(K.tarp, 4.6, 6.5);
    for (const [x, z, count, angle] of [
      [-3.4, 7.3, 3, 0],
      [-4.6, 7.1, 2, Math.PI / 2],
      [-3.6, 5.9, 1, 0],
    ])
      for (let level = 0; level < count; level++) add(S.crate, x, z, angle, level * 0.4822);
  } else if (profile === HEARTHFOLD_VILLAGE_SUPPORT.covered) {
    add(K.bench, -4.7, 0.8, Math.PI / 2);
    add(K.bench, 4.7, 0.8, -Math.PI / 2);
    add(K.offering, 1.4, 4.35);
  } else if (profile === HEARTHFOLD_VILLAGE_SUPPORT.shrine) {
    add(K.offering, -3, 5.1);
    add(K.offering, 3, 5.1);
  } else if (profile === HEARTHFOLD_VILLAGE_SUPPORT.wayside) {
    add(K.offering, 0, 1.95);
    add(K.bench, 3.25, 0.4, -Math.PI / 2);
  } else if (profile === HEARTHFOLD_VILLAGE_SUPPORT.checkpoint) {
    add(K.campTable, -4.65, -3.1, Math.PI / 2);
    add(K.campChair, -5.4, -3.1, Math.PI / 2);
    add(K.campaignChest, -4.65, -4.25);
    add(K.roadSign, 2.8, 2);
    add(K.hitchingPost, 4.7, 3, Math.PI / 2);
  }
  return placements;
}

export function hearthfoldVillageInteriorFurniture(kind, map) {
  const placements = [];
  const add = (key, x, z, angle = 0, y = 0, type = 'structure') =>
    placements.push(hearthfoldAuthoredPlacement(map, key, { x, y, z }, angle, type));
  if (kind === 'storehouse') {
    for (const [originX, originZ, rows, columns] of [
      [3, 3, 2, 4],
      [43, 3, 2, 4],
      [3, 17.5, 1, 3],
      [52, 17.5, 1, 2],
    ])
      for (let row = 0; row < rows; row++)
        for (let column = 0; column < columns; column++) {
          const x = originX + column * 3.6 + (row ? 0.5 : 0);
          const z = originZ + row * 3;
          const count = 1 + ((column + row) % 3);
          for (let level = 0; level < count; level++)
            add(S.crate, x, z, column % 2 ? Math.PI / 2 : 0, feet(level * 0.4822));
        }
    for (const [x, z, angle] of [
      [43, 17.5, 0.2],
      [47, 17.5, Math.PI / 2],
    ])
      add(S.barrel, x, z, angle);
    for (const [x, z, angle] of [
      [14, 17.5, Math.PI / 2],
      [18, 17.5, 0],
    ])
      add(HEARTHFOLD_BAKERY_KIT.grain, x, z, angle);
    for (const x of [20.5, 27.7, 35.8]) add(S.shelves, x, 1.05);
    add(HEARTHFOLD_TOWNHOUSE_KIT.desk, 23, 28, Math.PI / 2);
    add(C.chair, 26.5, 28, -Math.PI / 2);
    add(HEARTHFOLD_CARPENTER_KIT.workbench, 37, 28, -Math.PI / 2);
    add(K.campaignChest, 22.5, 36);
    add(K.campaignChest, 37.5, 36);
    add(S.crate, 22.5, 41);
  } else if (kind === 'shrine') {
    for (const x of [6.5, 16.5]) for (const z of [10, 30]) add(T.pew, x, z, Math.PI / 2);
    add(HEARTHFOLD_DECOR_KIT.offering, 27.5, 22.5, -Math.PI / 2);
    add(T.candles, 22.5, 8.25, -Math.PI / 2);
    add(T.candles, 22.5, 31.75, -Math.PI / 2);
    add(C.bookshelf, 3.5, 39.3, Math.PI);
    add(K.campaignChest, 3, 2);
  } else if (kind === 'watch') {
    add(C.bed, 1.8, 5.5, 0);
    add(HEARTHFOLD_TOWNHOUSE_KIT.desk, 15.5, 1.4, 0);
    add(C.chair, 15.5, 4.7, Math.PI);
    add(K.campaignChest, 19, 15.5, Math.PI / 2);
    add(K.campaignChest, 3.25, 16);
  } else throw new Error('Choose a connected village-support ground interior');
  return placements;
}

export function hearthfoldVillageWindowFacades(spec, floor = 0, { areaIndex = null } = {}) {
  const profile = getHearthfoldVillageSupport(spec);
  if (
    !profile ||
    (!profile.sourceWindows && (profile !== HEARTHFOLD_VILLAGE_SUPPORT.shrine || floor !== 0))
  )
    return [];
  const sideX = 3.769386649131775;
  const sideZ = Math.sqrt(2.97 ** 2 - (sideX - 2.2) ** 2);
  const definitions = profile.sourceWindows
    ? HEARTHFOLD_VILLAGE_WINDOW_VARIANTS.filter(
        (part) =>
          part.profileVersion === profile.version &&
          part.floor === floor &&
          (areaIndex === null || part.areaIndex === undefined || part.areaIndex === areaIndex)
      )
    : [
        {
          side: 'north',
          x: 0,
          z: -4.4,
          width: 1.3,
          sill: 1.07,
          height: 3.885101556777954 - 1.07,
          thickness: 0.8,
          insideAlong: 7.5,
          paneScale: 1,
        },
        ...[-2.15, 2.15].map((z) => ({
          side: 'west',
          x: -2.4,
          z,
          width: 0.58,
          sill: 1.35,
          height: 3.47680044 - 1.35,
          thickness: 0.8,
          insideAlong: z < 0 ? 7.5 : 32.5,
          paneScale: 0.7,
          maxCreatureSize: 'small',
        })),
        {
          side: 'west',
          x: -2.4,
          z: 0,
          width: 1.5,
          sill: 6.03,
          height: 2.04,
          thickness: 0.8,
          insideAlong: 22.5,
          paneScale: 0.7,
          maxCreatureSize: 'medium',
        },
        ...[-1, 1].map((sign) => ({
          side: sign < 0 ? 'north' : 'south',
          x: sideX,
          z: sideZ * sign,
          width: 0.628,
          sill: 1.47,
          height: 1.9884202480316162,
          thickness: 0.8,
          insideAlong: 17.5,
          paneScale: 0.7,
          exteriorRevealFeet: feet(0.2),
        })),
        {
          side: 'east',
          x: 5.17,
          z: 0,
          width: 0.82,
          sill: 1.47,
          height: 1.9884202480316162,
          thickness: 0.6,
          insideAlong: 22.5,
          paneScale: 0.7,
        },
      ];
  const origin = profile.origin;
  const elevation = buildingLevelElevation(spec, floor);
  return definitions.map((part) => ({
    ...part,
    wall: buildingLocalToFeet(spec, {
      x: feet(part.x - origin.x),
      y: 0,
      z: feet(part.z - origin.z),
    }),
    widthFeet: feet(part.width),
    sillFeet: feet(part.sill - (profile.floorMetres ?? 0)) - elevation,
    heightFeet: feet(part.height),
    thickness: feet(part.thickness ?? profile.sourceWalls.thickness),
    ...(profile.sourceWindows
      ? {
          maxCreatureSize: part.maxCreatureSize ?? 'small',
          exteriorRevealFeet:
            profile.round || part.sill + part.height > profile.sourceWalls.top ? 2 : 0.5,
          roofOpening: part.sill + part.height > profile.sourceWalls.top,
        }
      : {}),
  }));
}

export function hearthfoldVillageInteriorWindows(map, spec, floor = 0, options = {}) {
  const sourceWindows = !!getHearthfoldVillageSupport(spec)?.sourceWindows;
  return hearthfoldVillageWindowFacades(spec, floor, options).map((part) => {
    const poses = {
      north: [part.insideAlong, part.insideWallFeet ?? 0, 0],
      south: [part.insideAlong, part.insideWallFeet ?? map.grid.rows * 5, Math.PI],
      west: [part.insideWallFeet ?? 0, part.insideAlong, Math.PI / 2],
      east: [part.insideWallFeet ?? map.grid.cols * 5, part.insideAlong, -Math.PI / 2],
    };
    const [x, z, angle] = poses[part.side];
    const placement = hearthfoldAuthoredPlacement(
      map,
      sourceWindows ? part.interiorModelKey : T.interiorWindow,
      { x, y: sourceWindows ? part.sillFeet : part.sillFeet - feet(1.07) * part.paneScale, z },
      angle,
      'path'
    );
    if (!sourceWindows) {
      for (const axis of ['x', 'y', 'z']) placement.persistedScale[axis] *= part.paneScale;
    }
    return placement;
  });
}
