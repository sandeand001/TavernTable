// @ts-check
import { validateMapBoard, freezeSceneData } from './CampaignScene.js';
import { validateConnections } from './CampaignConnections.js';
import {
  COMPACT_STAIR_PROFILE,
  doorwayView,
  validDoorwayView,
} from './CampaignConnectionGeometry.js';
import { HATCH_HINGE_SIDES } from './HearthfoldCellarHatch.js';
import { validateSavedPlacement, samePlacement } from '../scene/token-adapter/SavedPlacements.js';
import { PLAYER_COMMAND_KINDS } from './PlayerCommandProtocol.js';
import { CONSTRUCTION_MATERIALS } from '../config/biome/ConstructionPalettes.js';
import { ALDER_GRATE_FIT } from '../config/assets/HearthfoldAlderTurretAssets.js';
import { isCastleExterior } from '../config/assets/HearthfoldCastleMaps.js';
import { validPublicCastleLanding } from './HearthfoldMappedStair.js';
import { HEARTHFOLD_INTERIOR_WALLS } from '../config/assets/HearthfoldAssets.js';
import { CAVERN_BIOME_KEYS, PLANNED_INTERIOR_BIOMES } from '../config/biome/BiomeConstants.js';
import {
  isAttackResponse,
  isCombatVisual,
  scopeVisualMissiles,
} from '../entities/characters/combat/ActionVisuals.js';
import { MAX_QUEUED_ATTACKS } from '../entities/characters/combat/AttackSeries.js';
import {
  isManualBonusDamage,
  MAX_FOLLOWUP_ROLLS,
  MISSILE_DART_EXPRESSION,
} from '../entities/characters/combat/HitDamage.js';
import {
  isWeaponVisual,
  stowedWeaponMount,
  WEAPON_APPEARANCES,
} from '../config/WeaponVisualCatalog.js';
import { isDefenceRequest } from '../entities/characters/combat/DefensiveDecisions.js';
import { isSpellSaveRequest } from '../entities/characters/combat/SpellImpacts.js';
import { TARGETING_LIMITS } from '../config/targeting/SpellProfiles.js';
import { COMBAT_STANCES, getManualAction } from '../config/HumanoidActionCatalog.js';
import {
  CAVERN_SIDES,
  SHAPED_CAVERN_RECIPE_VERSION,
} from '../terrain/generation/CavernInteriors.js';
import { INTERIOR_VERTICAL_CONNECTION_KINDS } from './InteriorLayoutPlan.js';
import {
  INTERIOR_STAIR_RELIEF_DEPTH_FEET,
  MAX_STAIR_RELIEF_COORDINATES,
} from './InteriorStairGeometry.js';
import {
  interiorWallPosition,
  interiorWallSlotSuffix,
  validInteriorAreaShape,
  validInteriorWallCoordinate,
} from './InteriorAreaShape.js';
import { EXOTIC_BIOME_APPEARANCES } from '../config/biome/ExoticBiomeAppearance.js';
import { TARGET_CREATURE_SIZES } from '../config/targeting/SpellProfiles.js';
import { DICE_MODES } from '../config/DicePreferences.js';
import { validateAuthoritativeRoll } from '../systems/dice/AuthoritativeRollProtocol.js';
import { normalizeDifficultTerrainAreas } from '../terrain/DifficultTerrain.js';

export const PLAYER_PUBLIC_VERSION = 1;
export const MAX_LOGICAL_GLIMPSES = 2000;
export const MAX_LOGICAL_GLIMPSE_ACTORS = 1000;
export const MAX_LOGICAL_GLIMPSE_SCENERY = 1000;
export const MAX_LOGICAL_GLIMPSE_CHARS = 8 * 1024 * 1024;
export const MAX_SCENERY_MASK_TRIANGLES = 100000;
const MAX_PUBLIC_STAIR_RELIEF_COORDINATES = 300000;
/** @type {Set<number>} */
const constructionMaterials = new Set(Object.values(CONSTRUCTION_MATERIALS));
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) =>
  object(value) && Object.keys(value).every((key) => keys.includes(key));
const id = (value) =>
  typeof value === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value) &&
  !value.startsWith('assigned-sheet-');
const revision = (value) => Number.isSafeInteger(value) && value >= 0;
const feet = (value) => Number.isFinite(value) && value >= 0;
const combatStance = (value) =>
  value === null || (typeof value === 'string' && Object.hasOwn(COMBAT_STANCES, value));
const point = (value) =>
  only(value, ['x', 'y', 'z']) && ['x', 'y', 'z'].every((axis) => Number.isFinite(value[axis]));
const invalid = (message = 'The host returned an invalid public player snapshot') => {
  throw Object.assign(new Error(message), { code: 'invalid-player-state' });
};
const sealedAssets = new WeakSet();

const weaponSlots = ['back', 'hip'];
const weaponRowKeys = ['slot', 'appearance', 'active', 'drawn'];

function validActorWeapons(actor) {
  if (
    (actor.weaponVisual !== undefined && !isWeaponVisual(actor.weaponVisual)) ||
    (actor.weaponDrawn !== undefined &&
      (typeof actor.weaponDrawn !== 'boolean' || !stowedWeaponMount(actor.weaponVisual)))
  )
    return false;
  if (!Object.hasOwn(actor, 'weaponLoadout')) return true;
  const rows = actor.weaponLoadout;
  if (
    !Array.isArray(rows) ||
    rows.length > weaponSlots.length ||
    Object.keys(rows).length !== rows.length
  )
    return false;
  const usedSlots = new Set();
  let hasActive = false;
  for (const row of rows) {
    if (
      !only(row, weaponRowKeys) ||
      Object.keys(row).length !== weaponRowKeys.length ||
      !weaponSlots.includes(row.slot) ||
      usedSlots.has(row.slot) ||
      typeof row.appearance !== 'string' ||
      !Object.hasOwn(WEAPON_APPEARANCES, row.appearance) ||
      WEAPON_APPEARANCES[row.appearance].slot !== row.slot ||
      typeof row.active !== 'boolean' ||
      typeof row.drawn !== 'boolean' ||
      (row.active && hasActive) ||
      (row.drawn && !row.active)
    )
      return false;
    usedSlots.add(row.slot);
    hasActive ||= row.active;
  }
  return true;
}

function validStairRelief(relief, passage, map) {
  if (
    !only(relief, ['positions', 'colors', 'materials']) ||
    !Array.isArray(relief.positions) ||
    !relief.positions.length ||
    relief.positions.length > MAX_STAIR_RELIEF_COORDINATES ||
    relief.positions.length % 9 !== 0 ||
    !Array.isArray(relief.colors) ||
    relief.colors.length !== relief.positions.length ||
    !Array.isArray(relief.materials) ||
    relief.materials.length !== relief.positions.length / 3 ||
    !relief.colors.every((value) => Number.isFinite(value) && value >= 0 && value <= 1) ||
    !relief.materials.every((value) => Number.isInteger(value) && constructionMaterials.has(value))
  )
    return false;
  const opening = map.terrain.geometry?.volumes.find(
    (volume) =>
      volume.id === passage.openingId && (volume.throughTerrain || passage.heightFeet !== undefined)
  );
  if (!opening) return false;
  const scale = map.grid.tileWorldSize / 5;
  const floor = passage.landingFeet
    ? passage.landingFeet.y * scale
    : passage.heightFeet !== undefined
      ? passage.heightFeet * scale
      : map.terrain.heights[passage.zFeet / 5][passage.xFeet / 5] * map.terrain.worldElevationUnit;
  const epsilon = 1e-4;
  for (let index = 0; index < relief.positions.length; index += 3) {
    const [x, y, z] = relief.positions.slice(index, index + 3);
    if (
      ![x, y, z].every(Number.isFinite) ||
      x < opening.bounds.min.x * scale - epsilon ||
      x > opening.bounds.max.x * scale + epsilon ||
      z < opening.bounds.min.z * scale - epsilon ||
      z > opening.bounds.max.z * scale + epsilon ||
      y < floor - INTERIOR_STAIR_RELIEF_DEPTH_FEET * scale - epsilon ||
      y > floor + epsilon
    )
      return false;
  }
  return true;
}

export function sealPlayerAssets(assets) {
  if (sealedAssets.has(assets)) return assets;
  validatePlayerAssets(assets);
  freezeSceneData(assets);
  sealedAssets.add(assets);
  return assets;
}

export function validatePlayerAssets(assets) {
  if (sealedAssets.has(assets)) return assets;
  if (
    !only(assets, [
      'location',
      'maps',
      'connections',
      'doorPanels',
      'logicalPassages',
      'outdoorWalkAccesses',
    ]) ||
    !only(assets.location, ['id', 'name']) ||
    !id(assets.location.id) ||
    typeof assets.location.name !== 'string' ||
    !Array.isArray(assets.maps) ||
    !assets.maps.length ||
    assets.maps.length > 256 ||
    !Array.isArray(assets.connections) ||
    (assets.logicalPassages !== undefined &&
      (!Array.isArray(assets.logicalPassages) || assets.logicalPassages.length > 4000)) ||
    (assets.doorPanels !== undefined &&
      (!Array.isArray(assets.doorPanels) || assets.doorPanels.length > 2000))
  )
    invalid();
  const maps = new Map();
  for (const map of assets.maps) {
    if (
      !only(map, [
        'id',
        'name',
        'locationId',
        'originFeet',
        'quarterTurns',
        'base',
        'castleRoom',
        'grid',
        'terrain',
        'floorContext',
        'stairNavigationPoints',
      ]) ||
      !id(map.id) ||
      maps.has(map.id) ||
      map.locationId !== assets.location.id ||
      typeof map.name !== 'string' ||
      !point(map.originFeet) ||
      ![0, 1, 2, 3].includes(map.quarterTurns) ||
      !['ground', 'floor'].includes(map.base) ||
      (map.castleRoom !== undefined && (map.castleRoom !== true || map.base !== 'floor')) ||
      !only(map.terrain, [
        'heights',
        'difficultTerrain',
        'movementMedia',
        'biome',
        'seed',
        'constructionVariant',
        'elevationScale',
        'worldElevationUnit',
        'treeDensity',
        'richShading',
        'sightBounds',
        'coverBounds',
        'structureGenerationEnabled',
        'geometry',
        'placeables',
        'renderStyle',
        'exteriorCavern',
        'exteriorWallModelKey',
        'exteriorWallHeightFeet',
        'nativeBuildingVolumeIds',
        'portcullises',
        'roofCutaways',
      ])
    )
      invalid();
    if (
      map.stairNavigationPoints !== undefined &&
      (!object(map.grid) ||
        !Array.isArray(map.stairNavigationPoints) ||
        map.stairNavigationPoints.length > 10000 ||
        map.stairNavigationPoints.some(
          (entry) =>
            !only(entry, ['x', 'y', 'z', 'distanceCost']) ||
            !['x', 'y', 'z'].every((axis) => Number.isFinite(entry[axis])) ||
            (entry.distanceCost !== undefined && entry.distanceCost !== true) ||
            entry.x < 0 ||
            entry.z < 0 ||
            entry.x >= map.grid.cols * 5 ||
            entry.z >= map.grid.rows * 5 ||
            Math.abs(entry.y) > 1000000
        ))
    )
      invalid('The public stair navigation is invalid');
    if (map.terrain.portcullises !== undefined) {
      if (!Array.isArray(map.terrain.portcullises) || map.terrain.portcullises.length > 256)
        invalid('The public portcullis models are invalid');
      const gates = new Set();
      for (const gate of map.terrain.portcullises) {
        if (
          !only(gate, [
            'id',
            'modelKey',
            'positionFeet',
            'angleRadians',
            'scaleFeet',
            'heightScale',
            'dropFeet',
            'center',
          ]) ||
          !id(gate.id) ||
          gates.has(gate.id) ||
          !['hearthfold-defences-portcullis-large-01', ALDER_GRATE_FIT.modelKey].includes(
            gate.modelKey
          ) ||
          !point(gate.positionFeet) ||
          !point(gate.center) ||
          !Number.isFinite(gate.angleRadians) ||
          !Number.isFinite(gate.scaleFeet) ||
          gate.scaleFeet <= 0 ||
          gate.scaleFeet > 1000000 ||
          (gate.heightScale !== undefined &&
            (!Number.isFinite(gate.heightScale) ||
              gate.heightScale <= 0 ||
              gate.heightScale > 2)) ||
          !Number.isFinite(gate.dropFeet) ||
          gate.dropFeet <= 0 ||
          gate.dropFeet > 1000000
        )
          invalid('The public portcullis model is invalid');
        gates.add(gate.id);
      }
    }
    if (map.terrain.roofCutaways !== undefined) {
      if (!Array.isArray(map.terrain.roofCutaways) || map.terrain.roofCutaways.length > 256)
        invalid('The public roof cutaways are invalid');
      const roofs = new Set();
      for (const roof of map.terrain.roofCutaways) {
        if (!object(roof)) invalid('The public roof cutaway is invalid');
        const roofVolume = map.terrain.geometry?.volumes.find(
          (volume) => volume.id === roof.roofVolumeId
        );
        const floorVolume = map.terrain.geometry?.volumes.find(
          (volume) => volume.id === roof.floorVolumeId
        );
        if (
          !only(roof, [
            'id',
            'modelKey',
            'positionFeet',
            'angleRadians',
            'scaleFeet',
            'roofVolumeId',
            'floorVolumeId',
          ]) ||
          !id(roof.id) ||
          roofs.has(roof.id) ||
          roof.modelKey !== 'hearthfold-defences-gatehouse-access-roof' ||
          !point(roof.positionFeet) ||
          !Number.isFinite(roof.angleRadians) ||
          !Number.isFinite(roof.scaleFeet) ||
          roof.scaleFeet <= 0 ||
          roof.scaleFeet > 1000000 ||
          !id(roof.roofVolumeId) ||
          !id(roof.floorVolumeId) ||
          roofVolume?.operation !== 'add' ||
          roofVolume.layerId !== 'roof' ||
          floorVolume?.operation !== 'add'
        )
          invalid('The public roof cutaway is invalid');
        roofs.add(roof.id);
      }
    }
    const geometry = map.terrain.geometry;
    if (
      geometry &&
      (!only(geometry, ['version', 'volumes', 'structures']) ||
        ![1, 2, 3, 4].includes(geometry.version))
    )
      invalid('The public geometry version or join data is not supported');
    if (
      geometry?.structures !== undefined &&
      (map.grid?.plannedInterior !== true ||
        !Array.isArray(geometry.structures) ||
        geometry.structures.some((spec) => {
          const dungeonWall =
            map.terrain.biome === 'dungeon' &&
            typeof spec?.id === 'string' &&
            /:wall:(north|east|south|west)$/.test(spec.id) &&
            spec.appearance?.facadeModelKey === 'source-dungeon-wall';
          const nativeWall =
            map.grid.exteriorWalls === true &&
            typeof map.terrain.exteriorWallModelKey === 'string' &&
            spec?.style === 'plain' &&
            !spec.ruined &&
            !spec.opening &&
            !spec.wallStairs &&
            spec.appearance?.facadeModelKey === map.terrain.exteriorWallModelKey &&
            Object.keys(spec).every((key) =>
              [
                'id',
                'kind',
                'xFeet',
                'zFeet',
                'baseFeet',
                'heightFeet',
                'diameterFeet',
                'lengthFeet',
                'widthFeet',
                'angleRadians',
                'style',
                'source',
                'ruined',
                'opening',
                'appearance',
              ].includes(key)
            );
          return (
            spec?.source !== 'generated' || spec.kind !== 'wall' || !(dungeonWall || nativeWall)
          );
        }))
    )
      invalid('The public interior wall models are invalid');
    if (map.terrain.renderStyle !== undefined && map.terrain.renderStyle !== 'cavern') invalid();
    if (
      map.terrain.exteriorWallHeightFeet !== undefined &&
      (map.grid.exteriorWalls !== true ||
        !Number.isFinite(map.terrain.exteriorWallHeightFeet) ||
        map.terrain.exteriorWallHeightFeet < 10 ||
        map.terrain.exteriorWallHeightFeet > 100)
    )
      invalid('The public interior wall height is invalid');
    if (
      map.terrain.exteriorWallModelKey !== undefined &&
      (!Object.hasOwn(HEARTHFOLD_INTERIOR_WALLS, map.terrain.biome) ||
        map.terrain.exteriorWallModelKey !== HEARTHFOLD_INTERIOR_WALLS[map.terrain.biome] ||
        map.grid?.plannedInterior !== true ||
        map.grid?.exteriorWalls !== true)
    )
      invalid('The public exterior wall presentation is invalid');
    validateMapBoard(map.grid, map.terrain, geometry ? 2 : 1, map.base);
    if (map.terrain.nativeBuildingVolumeIds !== undefined) {
      const ids = map.terrain.nativeBuildingVolumeIds;
      if (
        !Array.isArray(ids) ||
        ids.length > 2000 ||
        new Set(ids).size !== ids.length ||
        ids.some(
          (value) =>
            !id(value) ||
            !geometry?.volumes.some((volume) => volume.id === value && volume.operation === 'add')
        )
      )
        invalid('The native building presentation does not match its physical volumes');
    }
    if (
      map.grid.exteriorWalls === true &&
      (map.quarterTurns !== 0 || !PLANNED_INTERIOR_BIOMES.includes(map.terrain.biome))
    )
      invalid('The public exterior walls are invalid');
    const exterior = map.terrain.exteriorCavern;
    if (
      exterior !== undefined &&
      (!only(exterior, ['areaId', 'shape', 'version']) ||
        !id(exterior.areaId) ||
        !exterior.shape ||
        exterior.version !== SHAPED_CAVERN_RECIPE_VERSION ||
        map.grid.plannedInterior !== true ||
        map.quarterTurns !== 0 ||
        map.terrain.renderStyle !== 'cavern' ||
        !CAVERN_BIOME_KEYS.includes(map.terrain.biome) ||
        map.terrain.worldElevationUnit <= 0 ||
        !validInteriorAreaShape({
          widthFeet: map.grid.cols * 5,
          depthFeet: map.grid.rows * 5,
          shape: exterior.shape,
        }))
    )
      invalid('The public exterior cavern is invalid');
    maps.set(map.id, map);
  }
  for (const map of maps.values())
    if (map.floorContext) {
      const floor = map.floorContext;
      if (
        !only(floor, [
          'ownerMapId',
          'ceilingFeet',
          'terrainThicknessFeet',
          'floorAppearance',
          'cottageShellId',
        ]) ||
        map.base !== 'floor' ||
        !id(floor.ownerMapId) ||
        !(floor.ceilingFeet === null || Number.isFinite(floor.ceilingFeet)) ||
        !Number.isFinite(floor.terrainThicknessFeet) ||
        floor.terrainThicknessFeet <= 0 ||
        (floor.cottageShellId !== undefined &&
          (!id(floor.cottageShellId) ||
            !floor.cottageShellId.endsWith('-shell') ||
            !maps
              .get(floor.ownerMapId)
              ?.terrain.geometry?.volumes.some(
                (volume) => volume.id === floor.cottageShellId && volume.operation === 'add'
              ))) ||
        !(
          floor.floorAppearance === null ||
          (only(floor.floorAppearance, ['floorColor', 'floorMaterial']) &&
            Number.isInteger(floor.floorAppearance.floorColor) &&
            floor.floorAppearance.floorColor >= 0 &&
            floor.floorAppearance.floorColor <= 0xffffff &&
            Object.hasOwn(CONSTRUCTION_MATERIALS, floor.floorAppearance.floorMaterial))
        )
      )
        invalid();
    }
  const doorIds = new Set();
  if (assets.outdoorWalkAccesses !== undefined) {
    if (!Array.isArray(assets.outdoorWalkAccesses) || assets.outdoorWalkAccesses.length > 10000)
      invalid('The public outdoor walk access is invalid');
    const accessIds = new Set();
    for (const access of assets.outdoorWalkAccesses) {
      const map = maps.get(access.mapId);
      if (
        !only(access, [
          'id',
          'name',
          'kind',
          'mapId',
          'pointFeet',
          'surfaceId',
          'detail',
          'stepOffFeet',
        ]) ||
        (access.stepOffFeet !== undefined &&
          (!only(access.stepOffFeet, ['inside', 'outside']) ||
            !point(access.stepOffFeet.inside) ||
            !point(access.stepOffFeet.outside))) ||
        !id(access.id) ||
        accessIds.has(access.id) ||
        !map ||
        typeof access.name !== 'string' ||
        !['wall-walk', 'gate-parapet', 'parapet-return'].includes(access.kind) ||
        !point(access.pointFeet) ||
        typeof access.detail !== 'boolean' ||
        !(access.surfaceId === null || id(access.surfaceId)) ||
        access.pointFeet.x < 0 ||
        access.pointFeet.z < 0 ||
        access.pointFeet.x >= map.grid.cols * 5 ||
        access.pointFeet.z >= map.grid.rows * 5 ||
        Math.abs(access.pointFeet.y) > 1000000
      )
        invalid('The public outdoor walk access is invalid');
      accessIds.add(access.id);
    }
  }
  for (const door of assets.doorPanels || []) {
    if (
      !only(door, ['id', 'mapIds', 'cells', 'render', 'hallDoor', 'turretDoor', 'hatch']) ||
      (door.render !== undefined && typeof door.render !== 'boolean') ||
      !id(door.id) ||
      doorIds.has(door.id) ||
      !Array.isArray(door.mapIds) ||
      door.mapIds.length < 1 ||
      door.mapIds.length > 2 ||
      new Set(door.mapIds).size !== door.mapIds.length ||
      door.mapIds.some((mapId) => !maps.has(mapId)) ||
      !Array.isArray(door.cells) ||
      !door.cells.length ||
      door.cells.length > 256
    )
      invalid('The public door panel is invalid');
    const hallDoor = door.hallDoor;
    const fittedDoor = hallDoor ?? door.turretDoor;
    if (
      fittedDoor !== undefined &&
      (!only(fittedDoor, [
        'pointFeet',
        'angleRadians',
        'widthFeet',
        'heightFeet',
        'open',
        ...(hallDoor ? [] : ['style']),
      ]) ||
        (hallDoor
          ? door.turretDoor !== undefined ||
            door.mapIds.some(
              (mapId) =>
                !maps.get(mapId).castleRoom &&
                !(door.mapIds.length === 1 && isCastleExterior(mapId))
            )
          : !ALDER_SINGLE_DOOR_STYLES.includes(fittedDoor.style)) ||
        !point(fittedDoor.pointFeet) ||
        !Number.isFinite(fittedDoor.angleRadians) ||
        !Number.isFinite(fittedDoor.widthFeet) ||
        fittedDoor.widthFeet <= 0 ||
        fittedDoor.widthFeet > 20 ||
        !Number.isFinite(fittedDoor.heightFeet) ||
        fittedDoor.heightFeet <= 0 ||
        fittedDoor.heightFeet > 20 ||
        typeof fittedDoor.open !== 'boolean')
    )
      invalid('The public fitted door appearance is invalid');
    const hatch = door.hatch;
    if (
      hatch !== undefined &&
      (fittedDoor !== undefined ||
        !only(hatch, ['bounds', 'open', 'hingeSide', 'hingeAtMinZ', 'roof']) ||
        (hatch.roof !== undefined && hatch.roof !== true) ||
        (hatch.hingeSide !== undefined && !HATCH_HINGE_SIDES.includes(hatch.hingeSide)) ||
        (hatch.hingeAtMinZ !== undefined &&
          (hatch.hingeSide !== undefined || typeof hatch.hingeAtMinZ !== 'boolean')) ||
        !only(hatch.bounds, ['min', 'max']) ||
        !point(hatch.bounds.min) ||
        !point(hatch.bounds.max) ||
        !['x', 'y', 'z'].every((axis) => hatch.bounds.max[axis] > hatch.bounds.min[axis]) ||
        typeof hatch.open !== 'boolean' ||
        door.mapIds.some((mapId) => !maps.get(mapId).castleRoom && !isCastleExterior(mapId)))
    )
      invalid('The public castle hatch appearance is invalid');
    doorIds.add(door.id);
  }
  const obstacles = (assets.doorPanels || []).flatMap((door) => door.cells);
  if (obstacles.length > 10000) invalid('There are too many public door panels');
  for (const obstacle of obstacles) {
    if (
      !only(obstacle, ['min', 'max', 'planes']) ||
      !point(obstacle.min) ||
      !point(obstacle.max) ||
      !['x', 'y', 'z'].every((axis) => obstacle.min[axis] < obstacle.max[axis]) ||
      (obstacle.planes !== undefined &&
        (!Array.isArray(obstacle.planes) ||
          obstacle.planes.length < 4 ||
          obstacle.planes.length > 256))
    )
      invalid('The public sight obstacle is invalid');
    for (const plane of obstacle.planes || [])
      if (
        !only(plane, ['normal', 'distance']) ||
        !point(plane.normal) ||
        Math.hypot(plane.normal.x, plane.normal.y, plane.normal.z) < 1e-10 ||
        !Number.isFinite(plane.distance)
      )
        invalid('The public sight plane is invalid');
  }
  for (const connection of assets.connections)
    if (
      !only(connection, [
        'id',
        'name',
        'kind',
        'enabled',
        'open',
        'locked',
        'walkThrough',
        'ends',
        'pathFeet',
        'feature',
        'outsideMapId',
      ]) ||
      !only(connection.feature, ['mapId', 'volumeIds', 'terrainCells']) ||
      !Array.isArray(connection.ends) ||
      connection.ends.some((end) => !only(end, ['mapId', 'positionFeet']))
    )
      invalid('The public connection contains unsupported authoring data');
  validateConnections(assets.connections, assets.maps);
  const passageIds = new Set(assets.connections.map((connection) => connection.id));
  const passageSides = new Set();
  const passageSlots = new Map();
  const positionedSides = new Set();
  let stairReliefCoordinates = 0;
  for (const passage of assets.logicalPassages || []) {
    const vertical = INTERIOR_VERTICAL_CONNECTION_KINDS.includes(passage?.kind);
    const portal = passage?.kind === 'portal';
    const side = `${passage?.mapId}:${passage?.side}`;
    const map = maps.get(passage?.mapId);
    const positioned = Object.hasOwn(passage || {}, 'offsetFeet');
    const wallArea = map && {
      widthFeet: map.grid.cols * 5,
      depthFeet: map.grid.rows * 5,
      ...(map.terrain.exteriorCavern ? { shape: map.terrain.exteriorCavern.shape } : {}),
    };
    const slot =
      wallArea && CAVERN_SIDES.includes(passage?.side)
        ? side +
          interiorWallSlotSuffix(wallArea, passage) +
          (passage.kind === 'window' && passage.window?.exterior ? ':window' : '')
        : side;
    if (passage?.openingFeet !== undefined) {
      const opening = passage.openingFeet;
      if (
        !only(passage, ['id', 'mapId', 'kind', 'open', 'locked', 'pointFeet', 'openingFeet']) ||
        !id(passage.id) ||
        passageIds.has(passage.id) ||
        !map ||
        passage.kind !== 'door' ||
        typeof passage.open !== 'boolean' ||
        typeof passage.locked !== 'boolean' ||
        (passage.open && passage.locked) ||
        !point(passage.pointFeet) ||
        !only(opening, ['min', 'max']) ||
        !point(opening.min) ||
        !point(opening.max) ||
        ['x', 'y', 'z'].some((axis) => opening.min[axis] >= opening.max[axis]) ||
        [passage.pointFeet, opening.min, opening.max].some(
          (p) => p.x < 0 || p.z < 0 || p.x > map.grid.cols * 5 || p.z > map.grid.rows * 5
        )
      )
        invalid('The public local doorway is invalid');
      passageIds.add(passage.id);
      continue;
    }
    if (passage?.stairProfile !== undefined) {
      const onBoard = (position) =>
        point(position) &&
        position.x >= 0 &&
        position.z >= 0 &&
        position.x < map.grid.cols * 5 &&
        position.z < map.grid.rows * 5;
      if (
        !only(passage, ['id', 'mapId', 'kind', 'stairProfile', 'pointFeet', 'markerFeet']) ||
        !id(passage.id) ||
        passageIds.has(passage.id) ||
        passage.kind !== 'spiral-stairs' ||
        passage.stairProfile !== COMPACT_STAIR_PROFILE ||
        !map ||
        !onBoard(passage.pointFeet) ||
        !onBoard(passage.markerFeet)
      )
        invalid('The public compact stair approach is invalid');
      passageIds.add(passage.id);
      continue;
    }
    if (portal) {
      if (
        !only(passage, ['id', 'mapId', 'kind', 'xFeet', 'zFeet']) ||
        !id(passage.id) ||
        passageIds.has(passage.id) ||
        !map ||
        !Number.isSafeInteger(passage.xFeet) ||
        !Number.isSafeInteger(passage.zFeet) ||
        passage.xFeet < 0 ||
        passage.zFeet < 0 ||
        passage.xFeet % 5 !== 0 ||
        passage.zFeet % 5 !== 0 ||
        passage.xFeet >= map.grid.cols * 5 ||
        passage.zFeet >= map.grid.rows * 5
      )
        invalid('The public portal is invalid');
      passageIds.add(passage.id);
      continue;
    }
    if (vertical) {
      const landing = passage.landingFeet;
      const stairs = ['stairs', 'spiral-stairs', 'ramp', 'trap-door'].includes(passage.kind);
      if (
        !only(passage, [
          'id',
          'mapId',
          'kind',
          'xFeet',
          'zFeet',
          'floorDistanceFeet',
          'open',
          'direction',
          'openingId',
          'ropeVolumeId',
          'travelCostFeet',
          'stairEntry',
          'stairTop',
          'stairRelief',
          'heightFeet',
          'landingFeet',
        ]) ||
        !id(passage.id) ||
        passageIds.has(passage.id) ||
        !map ||
        !(passage.heightFeet !== undefined
          ? Number.isFinite(passage.xFeet)
          : Number.isSafeInteger(passage.xFeet)) ||
        !(passage.heightFeet !== undefined
          ? Number.isFinite(passage.zFeet)
          : Number.isSafeInteger(passage.zFeet)) ||
        passage.xFeet < 0 ||
        passage.zFeet < 0 ||
        (passage.heightFeet === undefined &&
          (passage.xFeet % 5 !== 0 || passage.zFeet % 5 !== 0)) ||
        (passage.heightFeet !== undefined &&
          (!Number.isFinite(passage.heightFeet) || Math.abs(passage.heightFeet) > 1000000)) ||
        passage.xFeet >= map.grid.cols * 5 ||
        passage.zFeet >= map.grid.rows * 5 ||
        (landing !== undefined &&
          (passage.kind !== 'trap-door' ||
            !(map.castleRoom || isCastleExterior(map.id)) ||
            !point(landing) ||
            Math.floor(landing.x / 5) * 5 !== passage.xFeet ||
            Math.floor(landing.z / 5) * 5 !== passage.zFeet ||
            !validPublicCastleLanding(passage, map))) ||
        !Number.isSafeInteger(passage.floorDistanceFeet) ||
        passage.floorDistanceFeet < 5 ||
        passage.floorDistanceFeet % 5 !== 0 ||
        (passage.direction !== undefined && !['up', 'down'].includes(passage.direction)) ||
        (passage.ropeVolumeId !== undefined &&
          (passage.kind !== 'rope' ||
            passage.direction !== 'up' ||
            !id(passage.ropeVolumeId) ||
            !map.terrain.geometry?.volumes.some(
              (volume) =>
                volume.id === passage.ropeVolumeId &&
                volume.operation === 'add' &&
                volume.bounds.min.x >= passage.xFeet &&
                volume.bounds.min.z >= passage.zFeet &&
                volume.bounds.max.x <= passage.xFeet + 5 &&
                volume.bounds.max.z <= passage.zFeet + 5
            ))) ||
        (passage.travelCostFeet !== undefined &&
          (!stairs ||
            !Number.isSafeInteger(passage.travelCostFeet) ||
            passage.travelCostFeet < 5 ||
            passage.travelCostFeet % 5 !== 0)) ||
        (passage.stairEntry !== undefined &&
          (!stairs ||
            passage.direction !== 'up' ||
            !only(passage.stairEntry, ['x', 'z']) ||
            !['x', 'z'].every((axis) => Number.isFinite(passage.stairEntry[axis])) ||
            passage.stairEntry.x < passage.xFeet ||
            passage.stairEntry.z < passage.zFeet ||
            passage.stairEntry.x >= passage.xFeet + 5 ||
            passage.stairEntry.z >= passage.zFeet + 5)) ||
        (passage.stairTop !== undefined &&
          (!stairs ||
            passage.direction !== 'up' ||
            !point(passage.stairTop) ||
            passage.stairTop.x < 0 ||
            passage.stairTop.z < 0 ||
            passage.stairTop.x >= map.grid.cols * 5 ||
            passage.stairTop.z >= map.grid.rows * 5)) ||
        (passage.stairRelief !== undefined &&
          (!stairs ||
            passage.direction !== 'down' ||
            !validStairRelief(passage.stairRelief, passage, map))) ||
        (passage.openingId !== undefined &&
          (!id(passage.openingId) ||
            passage.direction !== 'down' ||
            !INTERIOR_VERTICAL_CONNECTION_KINDS.includes(passage.kind) ||
            !map.terrain.geometry?.volumes.some(
              (volume) =>
                volume.id === passage.openingId &&
                volume.operation === 'subtract' &&
                (volume.throughTerrain || passage.heightFeet !== undefined)
            ))) ||
        (passage.kind === 'trap-door'
          ? typeof passage.open !== 'boolean'
          : Object.hasOwn(passage, 'open'))
      )
        invalid('The public floor connection is invalid');
      if (passage.stairRelief) {
        stairReliefCoordinates += passage.stairRelief.positions.length;
        if (stairReliefCoordinates > MAX_PUBLIC_STAIR_RELIEF_COORDINATES)
          invalid('The public stairwell views are too complex');
      }
      passageIds.add(passage.id);
      continue;
    }
    if (
      !only(passage, [
        'id',
        'mapId',
        'side',
        'offsetFeet',
        'wallFeet',
        'heightFeet',
        'kind',
        'open',
        'window',
        'door',
      ]) ||
      !id(passage.id) ||
      passageIds.has(passage.id) ||
      !map ||
      !CAVERN_SIDES.includes(passage.side) ||
      (passage.door !== undefined &&
        (passage.kind !== 'door' ||
          !only(passage.door, [
            'widthFeet',
            'heightFeet',
            'center',
            'outlineFeet',
            'mechanism',
            'openPassage',
            'native',
            'approachFeet',
          ]) ||
          ((passage.door.native !== undefined || passage.door.approachFeet !== undefined) &&
            (passage.door.native !== true ||
              (!map.castleRoom && !isCastleExterior(map.id)) ||
              !point(passage.door.approachFeet) ||
              passage.door.approachFeet.x < 0 ||
              passage.door.approachFeet.x >= map.grid.cols * 5 ||
              passage.door.approachFeet.z < 0 ||
              passage.door.approachFeet.z >= map.grid.rows * 5 ||
              !doorIds.has(passage.id))) ||
          (passage.door.openPassage !== undefined && passage.door.openPassage !== true) ||
          (passage.door.mechanism !== undefined && passage.door.mechanism !== 'portcullis') ||
          (passage.door.outlineFeet !== undefined &&
            (!Array.isArray(passage.door.outlineFeet) ||
              passage.door.outlineFeet.length < 3 ||
              passage.door.outlineFeet.length > 64 ||
              passage.door.outlineFeet.some(
                (p) =>
                  !Array.isArray(p) ||
                  p.length !== 2 ||
                  !p.every(Number.isFinite) ||
                  Math.abs(p[0]) > passage.door.widthFeet / 2 + 1e-5 ||
                  p[1] < 0 ||
                  p[1] > passage.door.heightFeet + 1e-5
              ))) ||
          !Number.isFinite(passage.door.widthFeet) ||
          passage.door.widthFeet < 0.5 ||
          passage.door.widthFeet > 100 ||
          !Number.isFinite(passage.door.heightFeet) ||
          passage.door.heightFeet < 5 ||
          passage.door.heightFeet > 100 ||
          !point(passage.door.center) ||
          passage.door.center.x < 0 ||
          passage.door.center.x > map.grid.cols * 5 ||
          passage.door.center.z < 0 ||
          passage.door.center.z > map.grid.rows * 5 ||
          Math.abs(passage.door.center.y) > 1000000)) ||
      passageSides.has(side) ||
      (passage.kind === 'window'
        ? !positioned ||
          Object.hasOwn(passage, 'open') ||
          !only(passage.window, [
            'exterior',
            'sillFeet',
            'heightFeet',
            'widthFeet',
            'centerFeet',
            'faceFeet',
            'centerNormalFeet',
            'approachFeet',
            'insideFaceFeet',
            'maxCreatureSize',
            'openingOutlineFeet',
            'frameBoundsFeet',
          ]) ||
          typeof passage.window.exterior !== 'boolean' ||
          (passage.window.frameBoundsFeet !== undefined &&
            (passage.window.exterior ||
              !only(passage.window.frameBoundsFeet, ['min', 'max']) ||
              !point(passage.window.frameBoundsFeet.min) ||
              !point(passage.window.frameBoundsFeet.max) ||
              ['x', 'y', 'z'].some(
                (axis) =>
                  passage.window.frameBoundsFeet.min[axis] >=
                    passage.window.frameBoundsFeet.max[axis] ||
                  passage.window.frameBoundsFeet.max[axis] -
                    passage.window.frameBoundsFeet.min[axis] >
                    100
              ) ||
              passage.window.frameBoundsFeet.min.x < -2 ||
              passage.window.frameBoundsFeet.min.z < -2 ||
              passage.window.frameBoundsFeet.max.x > map.grid.cols * 5 + 2 ||
              passage.window.frameBoundsFeet.max.z > map.grid.rows * 5 + 2)) ||
          !Number.isFinite(passage.window.sillFeet) ||
          !Number.isFinite(passage.window.heightFeet) ||
          !Number.isFinite(passage.window.widthFeet) ||
          !Number.isFinite(passage.window.centerFeet) ||
          !Number.isFinite(passage.window.faceFeet) ||
          !Number.isFinite(passage.window.centerNormalFeet) ||
          (passage.window.insideFaceFeet !== undefined &&
            !Number.isFinite(passage.window.insideFaceFeet)) ||
          (passage.window.maxCreatureSize !== undefined &&
            !TARGET_CREATURE_SIZES.includes(passage.window.maxCreatureSize)) ||
          (passage.window.openingOutlineFeet !== undefined &&
            (passage.window.exterior ||
              !Array.isArray(passage.window.openingOutlineFeet) ||
              passage.window.openingOutlineFeet.length < 3 ||
              passage.window.openingOutlineFeet.length > 64 ||
              passage.window.openingOutlineFeet.some(
                (point) =>
                  !Array.isArray(point) ||
                  point.length !== 2 ||
                  !point.every(Number.isFinite) ||
                  point[0] < 0 ||
                  point[0] >
                    5 *
                      (['north', 'south'].includes(passage.side) ? map.grid.cols : map.grid.rows) ||
                  point[1] < 0 ||
                  point[1] > 100
              ))) ||
          !only(passage.window.approachFeet, ['x', 'z']) ||
          !['x', 'z'].every((axis) => Number.isFinite(passage.window.approachFeet[axis])) ||
          passage.window.approachFeet.x < 0 ||
          passage.window.approachFeet.z < 0 ||
          passage.window.approachFeet.x >= map.grid.cols * 5 ||
          passage.window.approachFeet.z >= map.grid.rows * 5 ||
          passage.window.sillFeet < 0 ||
          passage.window.heightFeet <= 0 ||
          passage.window.widthFeet <= 0 ||
          passage.window.centerFeet < 0 ||
          passage.window.centerFeet >=
            5 * (['north', 'south'].includes(passage.side) ? map.grid.cols : map.grid.rows) ||
          (!passage.window.exterior &&
            (passage.window.sillFeet + passage.window.heightFeet > 100 ||
              (map.terrain.exteriorWallHeightFeet !== undefined &&
                passage.window.sillFeet + passage.window.heightFeet >
                  map.terrain.exteriorWallHeightFeet + 1e-5)))
        : Object.hasOwn(passage, 'window') ||
          ((Object.hasOwn(passage, 'kind') || Object.hasOwn(passage, 'open')) &&
            (passage.kind !== 'door' || typeof passage.open !== 'boolean' || !positioned))) ||
      (passage.wallFeet !== undefined &&
        (!positioned || !validInteriorWallCoordinate(wallArea, passage))) ||
      (passage.heightFeet !== undefined &&
        (!positioned ||
          !Number.isFinite(passage.heightFeet) ||
          Math.abs(passage.heightFeet) > 1000000)) ||
      (map.terrain.exteriorCavern &&
        (!positioned || interiorWallPosition(wallArea, passage) === null)) ||
      (positioned &&
        (!Number.isSafeInteger(passage.offsetFeet) ||
          passage.offsetFeet < 0 ||
          passage.offsetFeet % 5 !== 0 ||
          passage.offsetFeet >=
            5 * (['north', 'south'].includes(passage.side) ? map.grid.cols : map.grid.rows))) ||
      (!positioned && positionedSides.has(side))
    )
      invalid('The public cavern entrance is invalid');
    passageIds.add(passage.id);
    if (positioned) {
      positionedSides.add(side);
      if (!passageSlots.has(slot)) passageSlots.set(slot, new Map());
      const offsets = passageSlots.get(slot);
      if (!offsets.has(passage.offsetFeet)) offsets.set(passage.offsetFeet, []);
      const ranges = offsets.get(passage.offsetFeet);
      const bottom =
        passage.kind === 'window'
          ? passage.window.sillFeet + (passage.window.exterior ? 0 : (passage.heightFeet ?? 0))
          : null;
      const range =
        passage.kind === 'window'
          ? { min: bottom, max: bottom + passage.window.heightFeet }
          : passage.door
            ? {
                min: passage.door.center.y,
                max: passage.door.center.y + passage.door.heightFeet,
              }
            : null;
      if (
        ranges.some(
          (other) =>
            !range || !other || (range.min < other.max - 1e-5 && range.max > other.min + 1e-5)
        )
      )
        invalid(
          range ? 'The public wall openings overlap' : 'The public cavern entrance is invalid'
        );
      ranges.push(range);
    } else passageSides.add(side);
  }
  return assets;
}

export function validatePlayerPlacement(placement, maps = null) {
  if (
    !only(placement, ['mapId', 'gridX', 'gridY', 'facingAngle', 'pose']) ||
    !id(placement.mapId) ||
    !revision(placement.gridX) ||
    !revision(placement.gridY)
  )
    invalid();
  validateSavedPlacement(placement);
  if (maps) {
    const map = maps.get(placement.mapId);
    if (!map || placement.gridX >= map.grid.cols || placement.gridY >= map.grid.rows)
      invalid('The public actor placement is outside its authorized map');
  }
  return placement;
}

export function validateBudget(budget) {
  if (
    !only(budget, [
      'movementSpentFeet',
      'movementRemainingFeet',
      'movementAllowanceFeet',
      'actions',
      'bonusActions',
      'reactions',
      'attacksRemaining',
    ]) ||
    !['movementSpentFeet', 'movementRemainingFeet', 'movementAllowanceFeet'].every((key) =>
      feet(budget[key])
    ) ||
    Object.entries(budget).some(([key, value]) => !key.startsWith('movement') && !revision(value))
  )
    invalid('The public command budget is invalid');
}

function validateMotionWaypoint(step, previous, kind, maps) {
  if (step.trajectory === undefined) return validatePlayerPlacement(step, maps);
  if (
    !only(step, ['mapId', 'gridX', 'gridY', 'facingAngle', 'pose', 'trajectory', 'pace']) ||
    !['walk', 'swim', 'burrow'].includes(kind) ||
    (step.pace !== undefined &&
      (!['swim', 'burrow'].includes(kind) ||
        !Number.isFinite(step.pace) ||
        step.pace < 1 ||
        step.pace > 100))
  )
    invalid('The physical walking waypoint is invalid');
  const { trajectory, ...placement } = step;
  delete placement.pace;
  validatePlayerPlacement(placement, maps);
  if (
    !only(trajectory, ['kind', 'control1', 'control2']) ||
    !['line', 'cubic'].includes(trajectory.kind) ||
    (kind !== 'walk' && trajectory.kind !== 'line')
  )
    invalid('The physical walking trajectory is invalid');
  if (trajectory.kind === 'line') {
    if (!only(trajectory, ['kind'])) invalid('A straight trajectory cannot contain controls');
  } else if (
    !point(trajectory.control1) ||
    !point(trajectory.control2) ||
    previous.mapId !== step.mapId ||
    previous.pose.kind !== 'ground' ||
    step.pose.kind !== 'ground' ||
    Math.abs(previous.pose.world.y - step.pose.world.y) > 1e-6 ||
    [trajectory.control1, trajectory.control2].some(
      (point) => Math.abs(point.y - step.pose.world.y) > 1e-6
    )
  )
    invalid('The physical walking curve requires flat same-map controls');
  return step;
}

export function validatePlayerMotion(motion, maps = null) {
  if (
    !only(motion, ['kind', 'completed', 'from', 'route', 'continuing', 'stepOff']) ||
    !['walk', 'fly', 'fall', 'traverse', 'swim', 'burrow'].includes(motion.kind) ||
    motion.completed !== true ||
    (motion.stepOff !== undefined && (motion.stepOff !== true || motion.kind !== 'fall')) ||
    (motion.continuing !== undefined && typeof motion.continuing !== 'boolean') ||
    !Array.isArray(motion.route) ||
    !motion.route.length ||
    motion.route.length > 10000
  )
    invalid('The public completed motion is invalid');
  validatePlayerPlacement(motion.from, maps);
  let previous = motion.from;
  for (const step of motion.route) {
    validateMotionWaypoint(step, previous, motion.kind, maps);
    previous = step;
  }
  return motion;
}

export function validateLivePlayerMotion(motion, maps = null) {
  if (
    !only(motion, ['kind', 'completed', 'from', 'route', 'continuing', 'stepOff']) ||
    !['walk', 'fly', 'fall', 'traverse', 'swim', 'burrow'].includes(motion.kind) ||
    (motion.stepOff !== undefined &&
      (motion.stepOff !== true || motion.kind !== 'fall' || motion.completed !== true)) ||
    !(
      (motion.completed === false && motion.continuing === true) ||
      (motion.completed === true && motion.continuing !== true)
    ) ||
    !Array.isArray(motion.route) ||
    !motion.route.length ||
    motion.route.length > 10000
  )
    invalid('The public live motion is invalid');
  validatePlayerPlacement(motion.from, maps);
  let previous = motion.from;
  for (const step of motion.route) {
    validateMotionWaypoint(step, previous, motion.kind, maps);
    previous = step;
  }
  return motion;
}

export function validateLivePlayerPresentation(entry, maps = null) {
  if (
    !object(entry) ||
    Object.keys(entry).some(
      (key) => !['commandId', 'tokenId', 'kind', 'motion', 'placement'].includes(key)
    ) ||
    typeof entry.commandId !== 'string' ||
    !/^[a-zA-Z0-9_-]{8,100}$/.test(entry.commandId) ||
    !id(entry.tokenId)
  )
    invalid('The public live presentation is invalid');
  if (entry.kind === 'move') {
    if (
      Object.hasOwn(entry, 'placement') ||
      !object(entry.motion) ||
      Object.keys(entry).length !== 4
    )
      invalid('The public live movement presentation is invalid');
    validateLivePlayerMotion(entry.motion, maps);
  } else if (entry.kind === 'move-finish') {
    if (
      Object.hasOwn(entry, 'motion') ||
      Object.keys(entry).length !== 4 ||
      !object(entry.placement)
    )
      invalid('The public live movement finish is invalid');
    validatePlayerPlacement(entry.placement, maps);
  } else invalid('The public live presentation kind is invalid');
  return entry;
}

export function validatePlayerDicePresentation(entry, maps = null) {
  if (
    !only(entry, [
      'commandId',
      'tokenId',
      'kind',
      'rolls',
      'sceneRevision',
      'charactersRevision',
    ]) ||
    typeof entry.commandId !== 'string' ||
    !/^[a-zA-Z0-9_-]{8,100}$/.test(entry.commandId) ||
    !(entry.tokenId === null || id(entry.tokenId)) ||
    entry.kind !== 'dice' ||
    !Array.isArray(entry.rolls) ||
    !entry.rolls.length ||
    entry.rolls.length > 100
  )
    invalid('The shared dice presentation is invalid');
  for (const roll of entry.rolls) {
    validateAuthoritativeRoll(roll);
    if (maps && !maps.has(roll.mapId)) invalid('The shared dice are outside the authorized maps');
  }
  return entry;
}

export function scopePlayerReceipt(receipt, state) {
  const result = structuredClone(receipt);
  const targetId = result.visual?.resolution?.targetId;
  const maps = new Set(state.maps.map(({ id }) => id));
  const responsePair =
    result.attackResponse?.visual.contact ?? result.attackResponse?.visual.defence;
  const pair = result.visual?.contact ?? result.visual?.defence;
  const visible = new Set(state.publicScene?.actors.map(({ id }) => id) ?? []);
  if (result.visual?.missiles || result.followupRolls) {
    if (result.visual?.missiles) result.visual = scopeVisualMissiles(result.visual, visible);
    for (const roll of result.followupRolls ?? [])
      if (roll.targetTokenId !== undefined && !visible.has(roll.targetTokenId))
        roll.targetTokenId = null;
  }
  if (doorwayView(result)) {
    const observer = state.publicScene.actors.find(
      (actor) => actor.id === state.observerTokenId && actor.id === receipt.tokenId && actor.owned
    );
    if (
      !observer ||
      !maps.has(observer.mapId) ||
      observer.mapId !== state.publicScene.presentation.mapId ||
      !samePlacement(observer, receipt.placement)
    ) {
      delete result.doorwayTurn;
      delete result.doorwayYaw;
    }
  }
  if (result.visual?.spellImpact) {
    const impact = result.visual.spellImpact;
    if (!maps.has(impact.mapId)) delete result.visual.spellImpact;
    else impact.cues = impact.cues.filter(({ targetId }) => visible.has(targetId));
  }
  if (result.spellVisual) {
    const shared = state.publicScene.updates?.find(
      (entry) => entry.kind === 'emote' && entry.commandId === result.spellVisual.commandId
    );
    if (shared) result.spellVisual = structuredClone(shared);
    else delete result.spellVisual;
  }
  if (result.attackVisuals)
    result.attackVisuals = result.attackVisuals
      .filter(
        (entry) =>
          maps.has(entry.placement.mapId) &&
          state.publicScene.actors.some((actor) => actor.id === entry.tokenId) &&
          (!entry.resolution ||
            state.publicScene.actors.some((actor) => actor.id === entry.resolution.targetId))
      )
      .map((entry) => {
        if (entry.spellImpact)
          entry.spellImpact.cues = entry.spellImpact.cues.filter(({ targetId }) =>
            visible.has(targetId)
          );
        return entry;
      });
  if (
    result.attackResponse &&
    (!state.publicScene.actors.some((actor) => actor.id === result.attackResponse.tokenId) ||
      !state.publicScene.actors.some(
        (actor) => actor.id === result.attackResponse.visual.resolution.targetId
      ) ||
      (responsePair && !maps.has(responsePair.mapId)))
  )
    delete result.attackResponse;
  if (
    targetId &&
    (!state.publicScene?.actors.some((actor) => actor.id === targetId) ||
      (pair && !maps.has(pair.mapId)))
  )
    delete result.visual;
  const placements = [
    ...(receipt.from ? [receipt.from] : []),
    ...(receipt.motion ? [receipt.motion.from, ...receipt.motion.route] : []),
    ...(receipt.placement ? [receipt.placement] : []),
    ...(receipt.route || []),
  ];
  if (placements.every((placement) => maps.has(placement.mapId))) return result;
  delete result.motion;
  delete result.route;
  delete result.placement;
  delete result.from;
  return result;
}

function validatePlayerCommandReceipt(receipt, maps = null, commandId = null) {
  if (
    !only(receipt, [
      'kind',
      'tokenId',
      'costFeet',
      'budget',
      'placement',
      'route',
      'motion',
      'fall',
      'distanceFeet',
      'result',
      'actionId',
      'cost',
      'sequence',
      'roll',
      'rolls',
      'rerollRequired',
      'characterId',
      'facingAngle',
      'movement',
      'animationKey',
      'from',
      'visual',
      'attackResponse',
      'stepOff',
      'visualDeferred',
      'attackVisuals',
      'doorwayTurn',
      'doorwayYaw',
      'followupRolls',
      'spellVisual',
      'spellSavesPending',
    ]) ||
    (receipt.stepOff !== undefined &&
      (receipt.stepOff !== true || receipt.kind !== 'flight.drop')) ||
    !PLAYER_COMMAND_KINDS.includes(receipt.kind) ||
    !id(receipt.tokenId)
  )
    invalid('The public command receipt contains unsupported or private data');
  if (
    receipt.kind === 'condition.set' &&
    (!only(receipt, ['kind', 'tokenId', 'budget', 'costFeet']) ||
      (receipt.costFeet !== undefined && receipt.costFeet !== 0))
  )
    invalid('A condition change cannot report a movement cost or private sheet details');
  if (
    receipt.visualDeferred !== undefined &&
    (receipt.kind !== 'action.use' || receipt.visualDeferred !== true || receipt.rerollRequired)
  )
    invalid('Only a committed attack or defence can defer its visual');
  if (
    receipt.followupRolls !== undefined &&
    (receipt.kind !== 'action.use' ||
      receipt.rerollRequired ||
      receipt.visualDeferred ||
      !id(receipt.sequence) ||
      !Array.isArray(receipt.followupRolls) ||
      !receipt.followupRolls.length ||
      receipt.followupRolls.length > MAX_FOLLOWUP_ROLLS ||
      new Set(receipt.followupRolls.map((roll) => roll?.part)).size !==
        receipt.followupRolls.length ||
      receipt.followupRolls.some(
        (roll) =>
          !only(roll, ['part', 'label', 'expression', 'targetTokenId']) ||
          !revision(roll.part) ||
          roll.part >= MAX_FOLLOWUP_ROLLS ||
          !isManualBonusDamage({ label: roll.label, expression: roll.expression }) ||
          (roll.targetTokenId !== undefined &&
            (!(roll.targetTokenId === null || id(roll.targetTokenId)) ||
              roll.expression !== MISSILE_DART_EXPRESSION))
      ))
  )
    invalid('The committed action has invalid follow-up rolls');
  if (
    receipt.spellSavesPending !== undefined &&
    (receipt.spellSavesPending !== true || receipt.kind !== 'action.use' || !receipt.visualDeferred)
  )
    invalid('Only a saved cast can wait for saving throws');
  if (receipt.kind === 'attack.finish' || receipt.attackVisuals !== undefined) {
    if (
      !['attack.finish', 'turn.end'].includes(receipt.kind) ||
      !Array.isArray(receipt.attackVisuals) ||
      receipt.attackVisuals.length > MAX_QUEUED_ATTACKS ||
      new Set(receipt.attackVisuals.map((entry) => entry?.commandId)).size !==
        receipt.attackVisuals.length ||
      receipt.attackVisuals.some(
        (entry) => entry?.tokenId !== receipt.tokenId || entry.attackSeries !== true
      )
    )
      invalid('The finished attack sequence has invalid presentations');
    for (const entry of receipt.attackVisuals) validatePlayerVisual(entry, maps);
  }
  if (doorwayView(receipt) && (receipt.kind !== 'traverse' || !validDoorwayView(receipt)))
    invalid('The doorway camera bearing is invalid');
  if (receipt.budget) validateBudget(receipt.budget);
  if (receipt.spellVisual !== undefined) {
    if (receipt.kind !== 'spell.save' || receipt.rerollRequired || !receipt.spellVisual.spellImpact)
      invalid('The spell impact does not belong to this committed saving throw');
    validatePlayerVisual(receipt.spellVisual, maps);
  }
  if (receipt.visual !== undefined) {
    if (
      receipt.kind !== 'action.use' ||
      receipt.rerollRequired ||
      !isCombatVisual(receipt.visual) ||
      receipt.visual.resolution?.targetId === receipt.tokenId
    )
      invalid('The committed action has an invalid visual presentation');
  }
  if (
    receipt.attackResponse !== undefined &&
    (receipt.kind !== 'action.use' ||
      receipt.rerollRequired ||
      !isAttackResponse(receipt.attackResponse) ||
      receipt.attackResponse.tokenId === receipt.tokenId ||
      receipt.attackResponse.visual.resolution.targetId !== receipt.tokenId)
  )
    invalid('The finalized attack does not belong to this defensive response');
  if (receipt.placement) validatePlayerPlacement(receipt.placement, maps);
  if (receipt.from !== undefined) {
    if (receipt.kind !== 'emote' || receipt.actionId !== 'action-cover') invalid();
    validatePlayerVisual(
      {
        commandId,
        tokenId: receipt.tokenId,
        kind: 'emote',
        actionId: receipt.actionId,
        animationKey: receipt.animationKey,
        from: receipt.from,
        placement: receipt.placement,
      },
      maps
    );
  }
  if (receipt.motion) {
    validatePlayerMotion(receipt.motion, maps);
    const endpoint = { ...receipt.route.at(-1) };
    delete endpoint.trajectory;
    delete endpoint.pace;
    if (
      !feet(receipt.costFeet) ||
      !receipt.budget ||
      JSON.stringify(receipt.route) !== JSON.stringify(receipt.motion.route) ||
      JSON.stringify(receipt.placement) !== JSON.stringify(endpoint)
    )
      invalid('The approved route, destination, cost and motion do not agree');
  }
  return receipt;
}

function playerCommandResultHeader(result) {
  if (
    !object(result) ||
    result.version !== 1 ||
    typeof result.commandId !== 'string' ||
    !/^[a-zA-Z0-9_-]{8,100}$/.test(result.commandId) ||
    !['applied', 'duplicate'].includes(result.outcome) ||
    !only(result.applied, ['sceneRevision', 'charactersRevision']) ||
    !revision(result.applied.sceneRevision) ||
    !revision(result.applied.charactersRevision)
  )
    invalid('The public command result is invalid');
}

export function validatePlayerCommandAcknowledgement(result, options = {}) {
  playerCommandResultHeader(result);
  if (
    !only(result, [
      'version',
      'campaignId',
      'actorId',
      'commandId',
      'outcome',
      'applied',
      'receipt',
    ]) ||
    result.outcome !== 'applied' ||
    !id(result.campaignId) ||
    !id(result.actorId)
  )
    invalid('The public command acknowledgement is invalid');
  const maps = options.cachedAssets
    ? new Map(options.cachedAssets.maps.map((map) => [map.id, map]))
    : null;
  validatePlayerCommandReceipt(result.receipt, maps, result.commandId);
  return result;
}

export function validatePlayerCommandResult(result, options = {}) {
  playerCommandResultHeader(result);
  if (!only(result, ['version', 'commandId', 'outcome', 'applied', 'receipt', 'state']))
    invalid('The public command result is invalid');
  validatePlayerState(result.state, options);
  if (
    result.state.sceneRevision < result.applied.sceneRevision ||
    result.state.revision < result.applied.charactersRevision ||
    (result.outcome === 'duplicate' && result.state.publicScene.updates.length)
  )
    invalid('The public command result contains stale or replayed state');
  const receipt = result.receipt;
  const assets = result.state.publicScene.assets || options.cachedAssets;
  const maps = assets ? new Map(assets.maps.map((map) => [map.id, map])) : null;
  validatePlayerCommandReceipt(receipt, maps, result.commandId);
  if (
    doorwayView(receipt) &&
    (result.state.observerTokenId !== receipt.tokenId ||
      !result.state.publicScene.actors.some((actor) => actor.id === receipt.tokenId && actor.owned))
  )
    invalid('A doorway camera bearing requires the active assigned character');
  const targets = [
    ...(receipt.visual?.missiles?.map(({ tokenId }) => tokenId) ?? []),
    ...(receipt.followupRolls?.map(({ targetTokenId }) => targetTokenId) ?? []),
  ];
  if (
    targets.some(
      (tokenId) => tokenId && !result.state.publicScene.actors.some(({ id }) => id === tokenId)
    )
  )
    invalid('The committed spell targets are outside the authorized view');
  return result;
}

export function validatePlayerVisual(entry, maps = null) {
  const action = getManualAction(entry?.actionId);
  if (
    !only(entry, [
      'commandId',
      'tokenId',
      'kind',
      'sceneRevision',
      'charactersRevision',
      'actionId',
      'animationKey',
      'contact',
      'defence',
      'resolution',
      'missiles',
      'spellImpact',
      'placement',
      'from',
      'attackSeries',
      'combo',
    ]) ||
    entry.kind !== 'emote' ||
    typeof entry.commandId !== 'string' ||
    !/^[a-zA-Z0-9_-]{8,100}$/.test(entry.commandId) ||
    !id(entry.tokenId) ||
    (entry.attackSeries !== undefined &&
      (entry.attackSeries !== true ||
        entry.from !== undefined ||
        entry.missiles !== undefined ||
        entry.resolution?.result === 'pending')) ||
    (entry.combo !== undefined &&
      (!entry.attackSeries ||
        !only(entry.combo, ['batch', 'index', 'size']) ||
        !id(entry.combo.batch) ||
        !revision(entry.combo.index) ||
        !revision(entry.combo.size) ||
        entry.combo.size > MAX_QUEUED_ATTACKS ||
        entry.combo.index >= entry.combo.size)) ||
    !action ||
    action.id !== entry.actionId ||
    (action.animation
      ? action.animation.key !== entry.animationKey
      : !('choices' in action && action.choices?.includes(entry.animationKey))) ||
    (entry.sceneRevision !== undefined && !revision(entry.sceneRevision)) ||
    (entry.charactersRevision !== undefined && !revision(entry.charactersRevision))
  )
    invalid('The visual presentation is not a canonical actor action');
  validatePlayerPlacement(entry.placement, maps);
  const pair = entry.contact ?? entry.defence;
  if (
    entry.contact !== undefined ||
    entry.defence !== undefined ||
    entry.resolution !== undefined ||
    entry.missiles !== undefined ||
    entry.spellImpact !== undefined
  ) {
    if (
      !isCombatVisual({
        actionId: entry.actionId,
        animationKey: entry.animationKey,
        ...(entry.contact !== undefined ? { contact: entry.contact } : {}),
        ...(entry.defence !== undefined ? { defence: entry.defence } : {}),
        ...(entry.resolution !== undefined ? { resolution: entry.resolution } : {}),
        ...(entry.missiles !== undefined ? { missiles: entry.missiles } : {}),
        ...(entry.spellImpact !== undefined ? { spellImpact: entry.spellImpact } : {}),
      }) ||
      entry.resolution?.targetId === entry.tokenId ||
      (pair && pair.mapId !== entry.placement.mapId)
    )
      invalid('The paired combat presentation is invalid');
    const map = pair && maps?.get(pair.mapId);
    if (map) {
      const tile = map.grid.tileWorldSize;
      validatePlayerPlacement(
        {
          mapId: pair.mapId,
          gridX: Math.floor(pair.origin.x / tile),
          gridY: Math.floor(pair.origin.z / tile),
          facingAngle: pair.facingAngle,
          pose: { kind: 'ground', world: pair.origin },
        },
        maps
      );
    }
    if (entry.spellImpact) {
      const impact = entry.spellImpact;
      if (impact.castId !== entry.commandId || (maps && !maps.has(impact.mapId)))
        invalid('The spell impact is outside the authorized maps');
      const map = maps?.get(impact.mapId);
      if (map)
        for (const { origin, facingAngle } of impact.cues) {
          const tile = map.grid.tileWorldSize;
          validatePlayerPlacement(
            {
              mapId: impact.mapId,
              gridX: Math.floor(origin.x / tile),
              gridY: Math.floor(origin.z / tile),
              facingAngle,
              pose: { kind: 'ground', world: origin },
            },
            maps
          );
        }
    }
  }
  if (entry.actionId === 'action-cover') {
    validatePlayerPlacement(entry.from, maps);
    if (
      entry.from.mapId !== entry.placement.mapId ||
      entry.from.gridX !== entry.placement.gridX ||
      entry.from.gridY !== entry.placement.gridY ||
      entry.from.pose.kind !== 'ground' ||
      entry.placement.pose.kind !== 'ground' ||
      entry.from.pose.world.y !== entry.placement.pose.world.y
    )
      invalid('An approved Cover must preserve its supported cell and elevation');
  } else if (entry.from !== undefined) invalid();
  return entry;
}

export function decodePlayerTerrainBuffer(encoded) {
  if (
    typeof encoded !== 'string' ||
    encoded.length > 8 * 1024 * 1024 ||
    encoded.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)
  )
    invalid('The public terrain buffer is invalid');
  let binary;
  try {
    binary = atob(encoded);
  } catch (error) {
    throw Object.assign(new Error('The public terrain buffer is invalid', { cause: error }), {
      code: 'invalid-player-state',
    });
  }
  if (binary.length % 4 !== 0) invalid('The public terrain buffer is invalid');
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const result = new Float32Array(bytes.buffer);
  if (!result.every(Number.isFinite)) invalid('The public terrain buffer is invalid');
  return result;
}

function validateLogicalGlimpses(glimpses) {
  if (!Array.isArray(glimpses) || glimpses.length > MAX_LOGICAL_GLIMPSES)
    invalid('The public adjoining-room view is invalid');
  let total = 0;
  for (const glimpse of glimpses) {
    if (
      !only(glimpse, [
        'positions',
        'colors',
        'normals',
        'constructionMaterials',
        'actors',
        'scenery',
      ]) ||
      !Array.isArray(glimpse.actors) ||
      glimpse.actors.length > MAX_LOGICAL_GLIMPSE_ACTORS ||
      (glimpse.scenery !== undefined &&
        (!Array.isArray(glimpse.scenery) || glimpse.scenery.length > MAX_LOGICAL_GLIMPSE_SCENERY))
    )
      invalid('The public adjoining-room view is invalid');
    const buffers = ['positions', 'colors', 'normals', 'constructionMaterials'].map((key) => {
      if (typeof glimpse[key] !== 'string') invalid('The public adjoining-room view is invalid');
      total += glimpse[key].length;
      if (total > MAX_LOGICAL_GLIMPSE_CHARS) invalid('The public adjoining-room view is too large');
      return decodePlayerTerrainBuffer(glimpse[key]);
    });
    const [positions, colors, normals, styles] = buffers;
    if (
      positions.length % 9 !== 0 ||
      colors.length !== positions.length ||
      normals.length !== positions.length ||
      styles.length !== positions.length / 3 ||
      !styles.every((value) => Number.isInteger(value) && constructionMaterials.has(value))
    )
      invalid('The public adjoining-room geometry is invalid');
    for (const entry of glimpse.scenery || []) {
      if (!object(entry)) invalid('The public adjoining-room scenery is invalid');
      const appearance = Object.hasOwn(EXOTIC_BIOME_APPEARANCES, entry.biomeKey)
        ? EXOTIC_BIOME_APPEARANCES[entry.biomeKey]
        : null;
      const count = appearance
        ? Math.max(appearance.colors?.length || 0, appearance.opacities.length)
        : 0;
      if (
        !only(entry, [
          'type',
          'modelKey',
          'variantKey',
          'placeableId',
          'biomeKey',
          'appearanceVariant',
          'matrix',
          'bounds',
          'mask',
        ]) ||
        typeof entry.type !== 'string' ||
        entry.type.length > 100 ||
        typeof entry.modelKey !== 'string' ||
        !entry.modelKey.length ||
        ['modelKey', 'variantKey', 'placeableId'].some(
          (key) =>
            entry[key] !== undefined &&
            (typeof entry[key] !== 'string' ||
              entry[key].length > 500 ||
              /(?:^https?:|^data:|^blob:|\.\.)/i.test(entry[key]))
        ) ||
        !(
          entry.biomeKey === null ||
          (typeof entry.biomeKey === 'string' && entry.biomeKey.length <= 150)
        ) ||
        (entry.appearanceVariant !== undefined &&
          (!Number.isInteger(entry.appearanceVariant) ||
            entry.appearanceVariant < 0 ||
            entry.appearanceVariant >= count)) ||
        (count > 0 &&
          entry.modelKey !== 'source-dungeon-torch' &&
          entry.appearanceVariant === undefined) ||
        !Array.isArray(entry.matrix) ||
        entry.matrix.length !== 16 ||
        !entry.matrix.every((value) => Number.isFinite(value) && Math.abs(value) <= 1e12) ||
        [3, 7, 11].some((index) => Math.abs(entry.matrix[index]) > 1e-6) ||
        Math.abs(entry.matrix[15] - 1) > 1e-6 ||
        !only(entry.bounds, ['min', 'max']) ||
        !point(entry.bounds.min) ||
        !point(entry.bounds.max) ||
        ['x', 'y', 'z'].some((axis) => entry.bounds.min[axis] > entry.bounds.max[axis])
      )
        invalid('The public adjoining-room scenery is invalid');
      if (entry.mask !== undefined) {
        const mask = entry.mask;
        if (
          !only(mask, ['geometryKey', 'triangles', 'materials', 'barycentric']) ||
          typeof mask.geometryKey !== 'string' ||
          !/^[a-f0-9]{64}$/.test(mask.geometryKey)
        )
          invalid('The public adjoining-room scenery mask is invalid');
        const triangles = decodePlayerTerrainBuffer(mask.triangles);
        const materials = decodePlayerTerrainBuffer(mask.materials);
        const barycentric = decodePlayerTerrainBuffer(mask.barycentric);
        if (
          !triangles.length ||
          triangles.length > MAX_SCENERY_MASK_TRIANGLES ||
          materials.length !== triangles.length ||
          barycentric.length !== triangles.length * 6 ||
          triangles.some((value) => !Number.isInteger(value) || value < 0 || value > 1000000) ||
          materials.some((value) => !Number.isInteger(value) || value < 0 || value > 1000000)
        )
          invalid('The public adjoining-room scenery mask is invalid');
        for (let index = 0; index < barycentric.length; index += 2)
          if (
            barycentric[index] < -1e-5 ||
            barycentric[index + 1] < -1e-5 ||
            barycentric[index] + barycentric[index + 1] > 1 + 1e-5
          )
            invalid('The public adjoining-room scenery mask is invalid');
      }
      total += JSON.stringify(entry).length;
      if (total > MAX_LOGICAL_GLIMPSE_CHARS) invalid('The public adjoining-room view is too large');
    }
    for (const actor of glimpse.actors) {
      const poseFields = ['facingAngle', 'poseKind', 'prone', 'sizeMultiplier'];
      const hasPose = poseFields.some((key) => Object.hasOwn(actor || {}, key));
      if (
        !only(actor, [
          'id',
          'name',
          'type',
          'allegiance',
          'world',
          'facingAngle',
          'poseKind',
          'prone',
          'squeezing',
          'sizeMultiplier',
          'weaponVisual',
          'weaponDrawn',
          'weaponLoadout',
          'combatStance',
          'hold',
        ]) ||
        !id(actor.id) ||
        typeof actor.name !== 'string' ||
        actor.name.length > 100 ||
        typeof actor.type !== 'string' ||
        actor.type.length > 100 ||
        !['friendly', 'neutral', 'hostile'].includes(actor.allegiance) ||
        !point(actor.world) ||
        (hasPose && !poseFields.every((key) => Object.hasOwn(actor, key))) ||
        (actor.facingAngle !== undefined && !Number.isFinite(actor.facingAngle)) ||
        (actor.poseKind !== undefined &&
          !['ground', 'flight', 'wall', 'ledge', 'grip', 'swim', 'burrow'].includes(
            actor.poseKind
          )) ||
        (actor.prone !== undefined && typeof actor.prone !== 'boolean') ||
        (actor.squeezing !== undefined && typeof actor.squeezing !== 'boolean') ||
        (actor.sizeMultiplier !== undefined &&
          (!Number.isFinite(actor.sizeMultiplier) || actor.sizeMultiplier <= 0)) ||
        !validActorWeapons(actor) ||
        (actor.combatStance !== undefined && !combatStance(actor.combatStance)) ||
        (actor.hold !== undefined &&
          (!['wall', 'ledge', 'grip'].includes(actor.poseKind) ||
            !only(actor.hold, ['clip', 'time']) ||
            !['climbWall', 'climbWallDown', 'ledgeHang'].includes(actor.hold.clip) ||
            !Number.isFinite(actor.hold.time) ||
            actor.hold.time < 0))
      )
        invalid('The public adjoining-room actor is invalid');
      total += JSON.stringify(actor).length;
      if (total > MAX_LOGICAL_GLIMPSE_CHARS) invalid('The public adjoining-room view is too large');
    }
  }
}

export function validatePlayerState(state, { cachedAssets = null } = {}) {
  if (
    !object(state) ||
    state.scene !== null ||
    !revision(state.sceneRevision) ||
    !revision(state.revision) ||
    !object(state.campaign) ||
    !id(state.campaign.id) ||
    !['2014', '2024'].includes(state.campaign.ruleset) ||
    (state.campaign.diceMode !== undefined && !DICE_MODES.includes(state.campaign.diceMode)) ||
    !(state.observerTokenId === null || id(state.observerTokenId))
  )
    invalid();
  if (
    state.doors !== undefined &&
    (!Array.isArray(state.doors) ||
      state.doors.length > 2000 ||
      (state.observerTokenId === null && state.doors.length > 0) ||
      new Set(state.doors.map((door) => door?.id)).size !== state.doors.length ||
      state.doors.some(
        (door) =>
          !only(door, ['id', 'name', 'open', 'locked', 'control']) ||
          (door.control !== undefined &&
            (!only(door.control, ['kind', 'mapId', 'bounds']) ||
              door.control.kind !== 'portcullis' ||
              !id(door.control.mapId) ||
              !only(door.control.bounds, ['min', 'max']) ||
              !point(door.control.bounds.min) ||
              !point(door.control.bounds.max) ||
              ['x', 'y', 'z'].some(
                (axis) =>
                  door.control.bounds.max[axis] <= door.control.bounds.min[axis] ||
                  door.control.bounds.max[axis] - door.control.bounds.min[axis] > 100
              ))) ||
          !id(door.id) ||
          typeof door.name !== 'string' ||
          typeof door.open !== 'boolean' ||
          typeof door.locked !== 'boolean' ||
          (door.open && door.locked)
      ))
  )
    invalid('The host returned invalid nearby door controls');
  const snapshot = state.publicScene;
  if (
    !only(snapshot, [
      'version',
      'assetKey',
      'assets',
      'presentation',
      'actors',
      'updates',
      'glimpses',
    ]) ||
    snapshot.version !== PLAYER_PUBLIC_VERSION ||
    !only(snapshot.presentation, ['mapId', 'focusTokenId']) ||
    !Array.isArray(snapshot.actors) ||
    !Array.isArray(snapshot.updates)
  )
    invalid('The public player snapshot contains unsupported or private restore data');
  if (snapshot.glimpses !== undefined) validateLogicalGlimpses(snapshot.glimpses);
  const assets = snapshot.assets || cachedAssets;
  const maps = assets
    ? new Map(validatePlayerAssets(assets).maps.map((map) => [map.id, map]))
    : null;
  if (state.observerTokenId === null) {
    const arrival = state.arrival;
    const grant =
      arrival &&
      state.placementGrants?.find(
        (entry) => entry.id === arrival.grantId && entry.mapId === arrival.mapId
      );
    if (
      arrival &&
      (!only(arrival, ['grantId', 'mapId']) ||
        !grant ||
        typeof snapshot.assetKey !== 'string' ||
        !snapshot.assetKey.length ||
        snapshot.presentation.mapId !== grant.mapId ||
        !maps?.has(grant.mapId) ||
        state.gameplay?.ownedTokens?.length)
    )
      invalid('The render-only arrival preview does not match an authorized destination');
    if (
      (!arrival &&
        (snapshot.assets !== null ||
          snapshot.assetKey !== null ||
          snapshot.presentation.mapId !== null)) ||
      snapshot.presentation.focusTokenId !== null ||
      snapshot.actors.length ||
      snapshot.updates.length ||
      snapshot.glimpses?.length
    )
      invalid('A no-observer public snapshot cannot grant actor vision');
  } else if (
    state.arrival !== undefined ||
    typeof snapshot.assetKey !== 'string' ||
    !snapshot.assetKey.length ||
    !id(snapshot.presentation.mapId) ||
    snapshot.presentation.focusTokenId !== state.observerTokenId ||
    (maps && !maps.has(snapshot.presentation.mapId))
  )
    invalid();
  const actors = new Map();
  for (const actor of snapshot.actors) {
    if (
      !only(actor, [
        'id',
        'name',
        'type',
        'mapId',
        'gridX',
        'gridY',
        'pose',
        'facingAngle',
        'owned',
        'characterId',
        'portraitImage',
        'creatureSize',
        'weaponVisual',
        'weaponDrawn',
        'weaponLoadout',
        'combatStance',
        'sizeMultiplier',
        'movement',
        'flags',
        'visualCommand',
      ]) ||
      !id(actor.id) ||
      actors.has(actor.id) ||
      typeof actor.name !== 'string' ||
      typeof actor.type !== 'string' ||
      typeof actor.owned !== 'boolean' ||
      (actor.owned ? !id(actor.characterId) : actor.characterId !== null) ||
      !(actor.portraitImage === null || typeof actor.portraitImage === 'string') ||
      (actor.creatureSize !== undefined && !TARGET_CREATURE_SIZES.includes(actor.creatureSize)) ||
      !validActorWeapons(actor) ||
      (actor.combatStance !== undefined && !combatStance(actor.combatStance)) ||
      (actor.sizeMultiplier !== undefined &&
        (!Number.isFinite(actor.sizeMultiplier) || actor.sizeMultiplier <= 0)) ||
      !only(actor.movement, ['mode', 'type']) ||
      !['walk', 'run'].includes(actor.movement.mode) ||
      !['default', 'drunk'].includes(actor.movement.type) ||
      !only(actor.flags, ['prone', 'flightActive', 'swimActive', 'burrowActive', 'squeezing']) ||
      typeof actor.flags.prone !== 'boolean' ||
      typeof actor.flags.flightActive !== 'boolean' ||
      ['swimActive', 'burrowActive', 'squeezing'].some(
        (key) => actor.flags[key] !== undefined && typeof actor.flags[key] !== 'boolean'
      )
    )
      invalid();
    validatePlayerPlacement(
      {
        mapId: actor.mapId,
        gridX: actor.gridX,
        gridY: actor.gridY,
        facingAngle: actor.facingAngle,
        pose: actor.pose,
      },
      maps
    );
    actors.set(actor.id, actor);
  }
  if (state.observerTokenId !== null && !actors.get(state.observerTokenId)?.owned)
    invalid('The public observer must be an owned real actor');
  for (const update of snapshot.updates) {
    if (update?.kind === 'dice') {
      validatePlayerDicePresentation(update, maps);
      if (
        (update.tokenId !== null && !actors.has(update.tokenId)) ||
        !revision(update.sceneRevision) ||
        update.sceneRevision > state.sceneRevision ||
        !revision(update.charactersRevision) ||
        update.charactersRevision > state.revision
      )
        invalid('The shared dice do not belong to an authorized visible roll');
      continue;
    }
    if (update?.kind === 'emote') {
      validatePlayerVisual(update, maps);
      if (
        !actors.has(update.tokenId) ||
        update.missiles?.some(({ tokenId }) => !actors.has(tokenId)) ||
        update.spellImpact?.cues.some(({ targetId }) => !actors.has(targetId)) ||
        !revision(update.sceneRevision) ||
        update.sceneRevision > state.sceneRevision ||
        !revision(update.charactersRevision) ||
        update.charactersRevision > state.revision ||
        !samePlacement(update.placement, actors.get(update.tokenId))
      )
        invalid('The visual action does not match the currently visible actor');
      continue;
    }
    if (
      !only(update, [
        'commandId',
        'tokenId',
        'kind',
        'sceneRevision',
        'charactersRevision',
        'costFeet',
        'budget',
        'motion',
      ]) ||
      typeof update.commandId !== 'string' ||
      !/^[a-zA-Z0-9_-]{8,100}$/.test(update.commandId) ||
      !actors.has(update.tokenId) ||
      !PLAYER_COMMAND_KINDS.includes(update.kind) ||
      update.kind === 'condition.set' ||
      !revision(update.sceneRevision) ||
      update.sceneRevision > state.sceneRevision ||
      !revision(update.charactersRevision) ||
      update.charactersRevision > state.revision ||
      (update.costFeet !== undefined &&
        (!actors.get(update.tokenId).owned || !feet(update.costFeet))) ||
      (update.budget !== undefined && !actors.get(update.tokenId).owned)
    )
      invalid('The public update is not an authorized visible motion');
    if (update.budget !== undefined) validateBudget(update.budget);
    validatePlayerMotion(update.motion, maps);
    if (!samePlacement(update.motion.route.at(-1), actors.get(update.tokenId)))
      invalid('The public motion does not end at the current authorized actor placement');
  }
  const gameplay = state.gameplay;
  if (
    !only(gameplay, [
      'version',
      'commands',
      'ownedTokens',
      'turn',
      'defenceRequests',
      'tracker',
      'spellSaveRequests',
      'spellSavesPending',
    ]) ||
    gameplay.version !== 1 ||
    !Array.isArray(gameplay.commands) ||
    gameplay.commands.some((kind) => !PLAYER_COMMAND_KINDS.includes(kind)) ||
    !Array.isArray(gameplay.ownedTokens)
  )
    invalid();
  if (
    gameplay.defenceRequests !== undefined &&
    (!Array.isArray(gameplay.defenceRequests) ||
      gameplay.defenceRequests.length > 1 ||
      gameplay.defenceRequests.some(
        (request) =>
          !isDefenceRequest(request) ||
          !state.profile.characterIds.includes(request.characterId) ||
          !state.observers?.some(
            (observer) =>
              observer.id === request.tokenId && observer.characterId === request.characterId
          )
      ))
  )
    invalid('The defensive prompt is not scoped to an assigned target');
  if (
    (gameplay.spellSavesPending !== undefined && gameplay.spellSavesPending !== true) ||
    (gameplay.spellSaveRequests !== undefined &&
      (!gameplay.spellSavesPending ||
        !Array.isArray(gameplay.spellSaveRequests) ||
        gameplay.spellSaveRequests.length > TARGETING_LIMITS.targets ||
        new Set(gameplay.spellSaveRequests.map((request) => request?.tokenId)).size !==
          gameplay.spellSaveRequests.length ||
        gameplay.spellSaveRequests.some(
          (request) =>
            !isSpellSaveRequest(request) ||
            !state.profile.characterIds.includes(request.characterId) ||
            !state.observers?.some(
              ({ id, characterId }) => id === request.tokenId && characterId === request.characterId
            )
        )))
  )
    invalid('The spell save prompt is not scoped to an assigned target');
  const seen = new Set();
  for (const token of gameplay.ownedTokens) {
    if (
      !only(token, [
        'tokenId',
        'mapId',
        'availability',
        'economy',
        'availableActions',
        'canUndo',
        'armorClass',
        'movement',
        'walkingMetric',
        'difficultTerrainAreas',
        'queuedAttacks',
        'attackRolls',
        'attackDamage',
        'hitDamage',
        'weaponCarry',
      ]) ||
      !id(token.tokenId) ||
      seen.has(token.tokenId) ||
      !id(token.mapId) ||
      !object(token.availability) ||
      !object(token.economy) ||
      !Array.isArray(token.availableActions) ||
      (token.weaponCarry !== undefined &&
        (!only(token.weaponCarry, ['itemId', 'drawn']) ||
          !id(token.weaponCarry.itemId) ||
          typeof token.weaponCarry.drawn !== 'boolean')) ||
      typeof token.canUndo !== 'boolean' ||
      (token.armorClass !== undefined && !Number.isFinite(token.armorClass)) ||
      !only(token.movement, [
        'spentFeet',
        'remainingFeet',
        'allowanceFeet',
        'groundAllowanceFeet',
        'specialAllowanceFeet',
        'climbAllowanceFeet',
      ]) ||
      !Object.values(token.movement).every(feet) ||
      (token.walkingMetric !== undefined && !['grid', 'physical'].includes(token.walkingMetric))
    )
      invalid();
    if (token.difficultTerrainAreas !== undefined)
      normalizeDifficultTerrainAreas(token.difficultTerrainAreas);
    if (
      (token.queuedAttacks !== undefined &&
        (!revision(token.queuedAttacks) || token.queuedAttacks > MAX_QUEUED_ATTACKS)) ||
      (token.attackDamage !== undefined &&
        (!Array.isArray(token.attackDamage) ||
          token.attackDamage.length > MAX_QUEUED_ATTACKS * 30 ||
          new Set(token.attackDamage.map((roll) => `${roll?.sequence}:${roll?.part}`)).size !==
            token.attackDamage.length ||
          token.attackDamage.some(
            (roll) =>
              !only(roll, ['sequence', 'part', 'expression', 'label']) ||
              !id(roll.sequence) ||
              !revision(roll.part) ||
              roll.part >= 30 ||
              typeof roll.expression !== 'string' ||
              !/^[\d+\-dD\s]{1,160}$/.test(roll.expression) ||
              typeof roll.label !== 'string' ||
              !roll.label ||
              roll.label.length > 10000
          )))
    )
      invalid('The owned attack sequence has invalid damage options');
    if (
      token.attackRolls !== undefined &&
      (!Array.isArray(token.attackRolls) ||
        token.attackRolls.length > 10000 ||
        new Set(token.attackRolls.map((roll) => roll?.sequence)).size !==
          token.attackRolls.length ||
        token.attackRolls.some(
          (roll) =>
            !only(roll, ['sequence', 'label', 'rolls', 'targetId', 'result']) ||
            !id(roll.sequence) ||
            typeof roll.label !== 'string' ||
            !roll.label ||
            roll.label.length > 10000 ||
            !Array.isArray(roll.rolls) ||
            roll.rolls.length < 1 ||
            roll.rolls.length > 100 ||
            roll.rolls.some(
              (detail) =>
                !only(detail, ['total', 'breakdown']) ||
                typeof detail.breakdown !== 'string' ||
                detail.breakdown.length > 10000 ||
                (detail.total !== undefined &&
                  (!Number.isSafeInteger(detail.total) || !detail.breakdown))
            ) ||
            (roll.targetId !== undefined && !id(roll.targetId)) ||
            (roll.result !== undefined && !['hit', 'miss', 'pending'].includes(roll.result))
        ))
    )
      invalid('The owned attack rolls are invalid');
    if (
      token.hitDamage !== undefined &&
      (!Array.isArray(token.hitDamage) ||
        token.hitDamage.length > MAX_QUEUED_ATTACKS ||
        token.hitDamage.some(
          (hit) =>
            !only(hit, ['sequence', 'label', 'parts', 'bonuses', 'rolled']) ||
            !id(hit.sequence) ||
            typeof hit.label !== 'string' ||
            hit.label.length > 10000 ||
            !Array.isArray(hit.parts) ||
            hit.parts.length > 30 ||
            hit.parts.some(
              (part) =>
                !only(part, ['part', 'label', 'expression']) ||
                !revision(part.part) ||
                part.part >= 30 ||
                typeof part.label !== 'string' ||
                typeof part.expression !== 'string'
            ) ||
            !Array.isArray(hit.bonuses) ||
            hit.bonuses.some((bonus) => !isManualBonusDamage(bonus)) ||
            !Array.isArray(hit.rolled) ||
            hit.rolled.some(
              (roll) =>
                !only(roll, ['label', 'text']) ||
                typeof roll.label !== 'string' ||
                typeof roll.text !== 'string'
            )
        ))
    )
      invalid('The confirmed-hit damage presentation is invalid');
    for (const availability of Object.values(token.availability)) {
      if (
        !only(availability, ['allowed', 'code', 'reason', 'costFeet', 'visible']) ||
        typeof availability.allowed !== 'boolean' ||
        (availability.visible !== undefined && typeof availability.visible !== 'boolean') ||
        typeof availability.code !== 'string' ||
        !/^[a-z][a-z-]*$/.test(availability.code) ||
        (availability.reason !== undefined &&
          availability.reason !== null &&
          typeof availability.reason !== 'string') ||
        (availability.costFeet !== undefined && !feet(availability.costFeet))
      )
        invalid();
    }
    seen.add(token.tokenId);
  }
  if (
    gameplay.turn !== null &&
    (!only(gameplay.turn, ['active', 'number', 'tokenId']) ||
      gameplay.turn.active !== true ||
      !revision(gameplay.turn.number) ||
      !(gameplay.turn.tokenId === null || seen.has(gameplay.turn.tokenId)))
  )
    invalid();
  const tracker = gameplay.tracker;
  if (
    tracker !== undefined &&
    tracker !== null &&
    (!only(tracker, ['phase', 'round', 'entries']) ||
      !['initiative', 'turns'].includes(tracker.phase) ||
      !revision(tracker.round) ||
      !Array.isArray(tracker.entries) ||
      tracker.entries.length > 2000 ||
      new Set(tracker.entries.map((entry) => entry?.tokenId)).size !== tracker.entries.length ||
      tracker.entries.filter((entry) => entry?.current === true).length > 1 ||
      tracker.entries.some(
        (entry) =>
          !only(entry, ['tokenId', 'name', 'own', 'awaiting', 'current']) ||
          !id(entry.tokenId) ||
          typeof entry.name !== 'string' ||
          entry.name.length > 1000 ||
          ['own', 'awaiting', 'current'].some(
            (flag) => entry[flag] !== undefined && entry[flag] !== true
          )
      ))
  )
    invalid('The public turn order is invalid');
  return state;
}

export function emptyPlayerScene() {
  return {
    version: PLAYER_PUBLIC_VERSION,
    assetKey: null,
    assets: null,
    presentation: { mapId: null, focusTokenId: null },
    actors: [],
    updates: [],
  };
}
import { ALDER_SINGLE_DOOR_STYLES } from './HearthfoldAlderFittings.js';
