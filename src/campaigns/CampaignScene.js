import { getCharacterDefinition } from '../config/CharacterCatalog.js';
import { restoreCombat } from '../entities/characters/combat/persistence.js';
import { validateMovementRules } from '../entities/creatures/movement/movementRules.js';
import { getTokenBodyDimensions } from '../entities/creatures/TokenMovement.js';
import { GRID_CONFIG } from '../config/GameConstants.js';
import { PLANNED_CONSTRUCTED_INTERIOR_BIOMES } from '../config/biome/BiomeConstants.js';
import { validateSavedPlacement } from '../scene/token-adapter/SavedPlacements.js';
import { placedBunk } from '../entities/creatures/BunkOccupancy.js';
import { validateMovementEffects } from '../rules/falling.js';
import { TerrainGeometry } from '../terrain/TerrainGeometry.js';
import { boundsIntersectSolid } from '../terrain/ConvexGeometry.js';
import { validateConnections } from './CampaignConnections.js';
import { isOpeningHoldValid } from './CampaignOpeningClimb.js';
import { isSurfaceGripValid } from './CampaignSurfaceClimb.js';
import { normalizeDifficultTerrain } from '../terrain/DifficultTerrain.js';
import { normalizeMovementMedia } from '../terrain/MovementMedia.js';
import { createMediumMovementContext } from '../entities/creatures/movement/physicalMediumMovement.js';
import { validateInteriorLayouts } from './InteriorLayoutPersistence.js';
import { plannedHatchSupport, plannedInteriorHatches } from './InteriorShaftGeometry.js';
import { nativeGatehouseHatches } from './HearthfoldGatehouseRoof.js';
import {
  buildingFloorId,
  buildingSignature,
  buildingDimensions,
  buildingExteriorDoors,
  buildingExteriorDoor,
  buildingLevels,
  buildingLevelElevation,
  buildingLocalToFeet,
} from '../terrain/BuildingModel.js';
import { mapFeetToCampaign } from './CampaignCoordinates.js';
import { normalizeCavernRecipe, CAVERN_SIDES } from '../terrain/generation/CavernInteriors.js';
import { sameJsonValue } from '../utils/JsonValue.js';
import {
  hearthfoldBuildingPlacements,
  isHearthfoldBuilding,
} from '../terrain/generation/HearthfoldCottage.js';
import {
  TARGET_ALLEGIANCES,
  TARGET_CREATURE_TYPES,
  TARGET_CREATURE_SIZES,
} from '../config/targeting/SpellProfiles.js';

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const finite = (value, min = -1000000, max = 1000000) =>
  Number.isFinite(value) && value >= min && value <= max;
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const vector = (value) => record(value) && ['x', 'y', 'z'].every((key) => finite(value[key]));
const name = (value) => typeof value === 'string' && !!value.trim() && value.length <= 100;
const failure = (part) => {
  throw new Error(`The saved campaign scene has invalid ${part}; it was not reset`);
};
const sceneGeometryByLibrary = new WeakMap();

function jsonSettings(value, depth = 0) {
  if (depth > 5) return false;
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value))
    return value.length <= 100 && value.every((item) => jsonSettings(item, depth + 1));
  return (
    record(value) &&
    Object.keys(value).length <= 50 &&
    Object.entries(value).every(
      ([key, item]) =>
        !['__proto__', 'constructor', 'prototype'].includes(key) && jsonSettings(item, depth + 1)
    )
  );
}

function validateCamera(camera) {
  if (
    !record(camera) ||
    !vector(camera.target) ||
    !finite(camera.yaw) ||
    !finite(camera.pitch, -Math.PI, Math.PI) ||
    !finite(camera.zoom, 0.001, 10000) ||
    (camera.frameExit !== undefined && typeof camera.frameExit !== 'boolean') ||
    typeof camera.topDown !== 'boolean' ||
    typeof camera.isometric !== 'boolean' ||
    typeof camera.manualLock !== 'boolean' ||
    (camera.orbit !== null &&
      (!record(camera.orbit) ||
        !finite(camera.orbit.yaw) ||
        !finite(camera.orbit.pitch, -Math.PI, Math.PI) ||
        typeof camera.orbit.manualLock !== 'boolean'))
  )
    failure('camera');
}

function validateBoard(grid, terrain, version, base = 'ground', previousGeometry = null) {
  const minimumCols = grid?.plannedInterior === true ? 1 : GRID_CONFIG.MIN_COLS;
  const minimumRows = grid?.plannedInterior === true ? 1 : GRID_CONFIG.MIN_ROWS;
  if (
    !record(grid) ||
    (grid.plannedInterior !== undefined && typeof grid.plannedInterior !== 'boolean') ||
    (grid.exteriorWalls !== undefined &&
      (grid.exteriorWalls !== true || grid.plannedInterior !== true || !grid.interiorMask)) ||
    !integer(grid.cols, minimumCols, GRID_CONFIG.MAX_COLS) ||
    !integer(grid.rows, minimumRows, GRID_CONFIG.MAX_ROWS) ||
    !finite(grid.tileWorldSize, 0.001, 1000) ||
    (grid.interiorMask !== undefined &&
      (grid.plannedInterior !== true ||
        !Array.isArray(grid.interiorMask) ||
        grid.interiorMask.length !== grid.rows ||
        grid.interiorMask.some(
          (row) =>
            !Array.isArray(row) ||
            row.length !== grid.cols ||
            row.some((value) => typeof value !== 'boolean')
        ) ||
        !grid.interiorMask.some((row) => row.some(Boolean))))
  )
    failure('grid dimensions');
  const inside = (x, y) => integer(x, 0, grid.cols - 1) && integer(y, 0, grid.rows - 1);
  if (
    !record(terrain) ||
    !Array.isArray(terrain.heights) ||
    terrain.heights.length !== grid.rows ||
    terrain.heights.some(
      (row) =>
        !Array.isArray(row) || row.length !== grid.cols || row.some((height) => !finite(height))
    ) ||
    (terrain.biome !== null && (typeof terrain.biome !== 'string' || terrain.biome.length > 150)) ||
    !integer(terrain.seed, 0, 0xffffffff) ||
    (terrain.constructionVariant !== undefined &&
      (grid.plannedInterior !== true ||
        !PLANNED_CONSTRUCTED_INTERIOR_BIOMES.includes(terrain.biome) ||
        !integer(terrain.constructionVariant, 0, 0xffff))) ||
    !finite(terrain.elevationScale, 0, 10000) ||
    !finite(terrain.worldElevationUnit, 0, 1000) ||
    !finite(terrain.treeDensity, 0, 100) ||
    (terrain.structureGenerationEnabled !== undefined &&
      typeof terrain.structureGenerationEnabled !== 'boolean') ||
    (terrain.generationRecipe !== undefined &&
      (!record(terrain.generationRecipe) || !jsonSettings(terrain.generationRecipe))) ||
    !record(terrain.richShading) ||
    !jsonSettings(terrain.richShading) ||
    !Array.isArray(terrain.placeables) ||
    terrain.placeables.length > 50000
  )
    failure('terrain');
  let physical = null;
  if (terrain.cavern !== undefined) {
    const cavern = normalizeCavernRecipe(terrain.cavern);
    if ((grid.cols < 5 || grid.rows < 5) && !(grid.plannedInterior === true && cavern.version >= 8))
      failure('cavern grid dimensions');
    if (
      cavern.version >= 8 &&
      (grid.plannedInterior !== true ||
        cavern.openings.some(
          ({ side, offsetFeet }) =>
            offsetFeet >= 5 * (['north', 'south'].includes(side) ? grid.cols : grid.rows)
        ) ||
        cavern.landings.some(
          ({ xFeet, zFeet }) => xFeet >= grid.cols * 5 || zFeet >= grid.rows * 5
        ))
    )
      failure('planned cavern connections');
    if (terrain.cavern.version === 1 && !terrain.geometry) failure('cavern geometry');
  }
  const feetPerWorld = 5 / grid.tileWorldSize;
  normalizeMovementMedia(terrain.movementMedia, {
    widthFeet: grid.cols * 5,
    depthFeet: grid.rows * 5,
  });
  const difficultTerrain = normalizeDifficultTerrain(
    terrain.difficultTerrain,
    grid.cols,
    grid.rows
  );
  if (terrain.geometry !== undefined || base === 'floor') {
    if (terrain.geometry !== undefined && version !== 2) failure('geometry version');
    if (terrain.geometry === undefined && version === 2) failure('map geometry');
    const elevationUnit = terrain.worldElevationUnit;
    const source = {
      cols: grid.cols,
      rows: grid.rows,
      base,
      feetPerWorld,
      elevationUnit,
      heights: terrain.heights,
      difficultTerrain,
      volumes: terrain.geometry,
    };
    if (previousGeometry && sameJsonValue(previousGeometry.source, source)) {
      physical = previousGeometry;
    } else {
      // Validation geometry owns its heights; later edits to the input cannot alter cached support.
      const heights = terrain.heights.map((row) => row.slice());
      const geometry = new TerrainGeometry({
        widthFeet: grid.cols * 5,
        depthFeet: grid.rows * 5,
        terrainThicknessFeet: base === 'floor' ? 0.5 : null,
        difficultTerrain,
        getTerrainHeightFeet: (x, z) =>
          heights[Math.floor(z / 5)][Math.floor(x / 5)] * elevationUnit * feetPerWorld,
      });
      if (terrain.geometry !== undefined) geometry.load(terrain.geometry);
      physical = {
        geometry,
        source: { ...source, heights, volumes: terrain.geometry && geometry.save() },
      };
    }
  } else if (version === 2) failure('map geometry');
  for (const spec of physical?.geometry.getStructures() || [])
    if (isHearthfoldBuilding(spec)) hearthfoldBuildingPlacements(spec, { grid, terrain });
  for (const placement of terrain.placeables) {
    if (
      !record(placement) ||
      !inside(placement.gridX, placement.gridY) ||
      typeof placement.type !== 'string' ||
      placement.type.length > 100 ||
      !vector(placement.persistedScale) ||
      ['x', 'y', 'z'].some((key) => placement.persistedScale[key] <= 0) ||
      ['modelKey', 'variantKey', 'placeableId'].some(
        (key) =>
          placement[key] !== undefined &&
          (typeof placement[key] !== 'string' ||
            placement[key].length > 500 ||
            /(?:^https?:|^data:|^blob:|\.\.)/i.test(placement[key]))
      ) ||
      (placement.alignedCaveModules !== undefined &&
        typeof placement.alignedCaveModules !== 'boolean') ||
      (placement.heightOffset !== undefined && !finite(placement.heightOffset)) ||
      (placement.gridOffsetX === undefined) !== (placement.gridOffsetY === undefined) ||
      (placement.gridOffsetX !== undefined &&
        (!finite(placement.gridOffsetX, -0.5, 0.5) || !finite(placement.gridOffsetY, -0.5, 0.5)))
    )
      failure('placeable references');
  }
  if (terrain.sceneryVisibility !== undefined) {
    const visibility = terrain.sceneryVisibility;
    if (
      !record(visibility) ||
      Object.keys(visibility).some((key) => !['version', 'models', 'sightOwners'].includes(key)) ||
      visibility.version !== 2 ||
      !Array.isArray(visibility.models) ||
      visibility.models.length > 50000 ||
      !Array.isArray(visibility.sightOwners) ||
      visibility.sightOwners.length !== (terrain.sightBounds?.length ?? 0) ||
      new Set(visibility.sightOwners).size !== visibility.sightOwners.length ||
      visibility.sightOwners.some((index) => !integer(index, 0, terrain.placeables.length - 1))
    )
      failure('scenery visibility');
    const modelKeys = new Set();
    for (const model of visibility.models) {
      if (
        !record(model) ||
        Object.keys(model).some(
          (key) => !['modelKey', 'bounds', 'supportMinY', 'sightBounds'].includes(key)
        ) ||
        typeof model.modelKey !== 'string' ||
        !model.modelKey.length ||
        model.modelKey.length > 500 ||
        /(?:^https?:|^data:|^blob:|\.\.)/i.test(model.modelKey) ||
        modelKeys.has(model.modelKey) ||
        !finite(model.supportMinY) ||
        !record(model.bounds) ||
        [model.bounds, model.sightBounds]
          .filter((bounds) => bounds !== undefined)
          .some(
            (bounds) =>
              !record(bounds) ||
              Object.keys(bounds).some((key) => !['min', 'max'].includes(key)) ||
              !vector(bounds.min) ||
              !vector(bounds.max) ||
              ['x', 'y', 'z'].some((axis) => bounds.min[axis] > bounds.max[axis])
          )
      )
        failure('scenery visibility');
      modelKeys.add(model.modelKey);
    }
  }
  for (const key of ['coverBounds', 'sightBounds']) {
    if (
      terrain[key] !== undefined &&
      (!Array.isArray(terrain[key]) ||
        terrain[key].length > 50000 ||
        terrain[key].some(
          (bounds) =>
            !record(bounds) ||
            !vector(bounds.min) ||
            !vector(bounds.max) ||
            ['x', 'y', 'z'].some((axis) => bounds.min[axis] > bounds.max[axis])
        ))
    )
      failure(key === 'coverBounds' ? 'structure cover bounds' : 'physical sight bounds');
  }
  return { grid, terrain, inside, geometry: physical?.geometry ?? null, feetPerWorld, physical };
}

export { validateBoard as validateMapBoard };

export function freezeSceneData(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  for (const child of Object.values(value)) freezeSceneData(child, seen);
  return Object.freeze(value);
}

export function reuseSceneGeometry(previousLibrary, nextLibrary) {
  const cached = sceneGeometryByLibrary.get(previousLibrary);
  if (cached) sceneGeometryByLibrary.set(nextLibrary, cached);
}

export function validateScene(scene, { ruleset, library }) {
  if (!record(scene) || ![1, 2, 3].includes(scene.version) || scene.ruleset !== ruleset)
    failure('version or ruleset');
  const movementRules = validateMovementRules(scene.movementRules);
  const boards = new Map();
  const previousGeometry = sceneGeometryByLibrary.get(library);
  let legacyBoard = null;
  if (scene.version === 3) {
    if (!Array.isArray(scene.maps) || !scene.maps.length || scene.maps.length > 128)
      failure('map collection');
    for (const map of scene.maps) {
      if (
        !record(map) ||
        !identifier(map.id) ||
        boards.has(map.id) ||
        !name(map.name) ||
        !vector(map.originFeet) ||
        !integer(map.quarterTurns, 0, 3) ||
        !['ground', 'floor'].includes(map.base) ||
        (map.castleRoom !== undefined && (map.castleRoom !== true || map.base !== 'floor'))
      )
        failure('map identity or physical anchor');
      boards.set(
        map.id,
        validateBoard(
          map.grid,
          map.terrain,
          map.terrain?.geometry ? 2 : 1,
          map.base,
          previousGeometry?.get(map.id)
        )
      );
      if (
        map.terrain.placeables.some((entry) => ['structure', 'building'].includes(entry.type)) &&
        !map.terrain.coverBounds?.length
      )
        failure('map structure cover; load and capture the original board before migration');
    }
    validateCampaignLocations(scene);
    const byId = new Map(scene.maps.map((map) => [map.id, map]));
    for (const map of scene.maps) {
      if (map.cavern === undefined) continue;
      const ref = map.cavern,
        owner = byId.get(ref?.ownerMapId),
        parent = ref?.parentMapId === null ? null : byId.get(ref?.parentMapId);
      if (
        !record(ref) ||
        ref.version !== 1 ||
        !owner?.terrain.cavern ||
        !map.terrain.cavern ||
        map.base !== (map.terrain.cavern?.version >= 2 ? 'ground' : 'floor') ||
        !integer(ref.seed, 0, 0xffffffff) ||
        !['generated', 'manual'].includes(ref.source) ||
        (ref.parentMapId === null
          ? map.id !== owner.id || ref.side !== null
          : !parent?.terrain.cavern || parent.id === map.id || !CAVERN_SIDES.includes(ref.side))
      )
        failure('connected cavern area');
    }
    for (const map of scene.maps) {
      if (map.building === undefined) continue;
      const ref = map.building,
        owner = byId.get(ref?.ownerMapId);
      const spec = owner?.terrain.geometry?.structures?.find(
        (entry) => entry.id === ref?.structureId
      );
      if (
        !record(ref) ||
        !spec?.building ||
        !buildingLevels(spec).some((level) => level.id === ref.floor) ||
        map.base !== 'floor' ||
        map.id !== buildingFloorId(owner.id, spec.id, ref.floor) ||
        ref.signature !== buildingSignature(spec) ||
        !finite(ref.offsetX, -1e-6, 5 + 1e-6) ||
        !finite(ref.offsetZ, -1e-6, 5 + 1e-6)
      )
        failure('building floor ownership');
      const { length, width } = buildingDimensions(spec);
      const expected = mapFeetToCampaign(
        owner,
        buildingLocalToFeet(spec, {
          x: -length / 2,
          y: buildingLevelElevation(spec, ref.floor),
          z: -width / 2,
        })
      );
      const actual = mapFeetToCampaign(map, { x: ref.offsetX, y: 0, z: ref.offsetZ });
      if (
        Math.hypot(expected.x - actual.x, expected.y - actual.y, expected.z - actual.z) > 1e-5 ||
        Math.abs(ref.lengthFeet - length) > 1e-6 ||
        Math.abs(ref.widthFeet - width) > 1e-6
      )
        failure('building floor alignment');
    }
    if (scene.buildingAssemblies !== undefined) {
      if (scene.buildingAssemblies !== 1) failure('building assembly version');
      for (const owner of scene.maps)
        for (const spec of owner.terrain.geometry?.structures || []) {
          if (!spec.building) continue;
          if (owner.building) failure('nested building assembly');
          const levels = ['separate', 'open'].includes(spec.building.interiorMode)
            ? hearthfoldVillageNativeLevels(spec)
            : buildingLevels(spec);
          for (const { id: floor } of levels)
            if (!byId.has(buildingFloorId(owner.id, spec.id, floor)))
              failure('missing building storey');
        }
    }
    if (!record(scene.view) || !boards.has(scene.view.mapId)) failure('participant map view');
    validateConnections(scene.connections, scene.maps);
    validateLogicalPassages(scene.logicalPassages, scene.maps, scene.connections);
    validateInteriorLayouts(scene.interiorLayouts, scene);
    for (const owner of scene.maps)
      for (const spec of owner.terrain.geometry?.structures || []) {
        if (spec.building?.interiorMode !== 'separate') continue;
        const links = (scene.logicalPassages || []).filter(
          (passage) =>
            passage.version === 5 &&
            passage.building?.ownerMapId === owner.id &&
            passage.building.structureId === spec.id
        );
        const primary = links.find(
          ({ building }) => building.entryId === undefined || building.entryId === 'main'
        );
        const profile = getHearthfoldVillageSupport(spec);
        const legacyRoadOnly =
          primary?.kind === 'outside' &&
          profile?.portcullis &&
          links.every((link) => !profile.wallWalkEntrances.includes(link.building.entryId));
        const entrances = buildingExteriorDoors(spec).filter(
          (entry) => !legacyRoadOnly || !profile.wallWalkEntrances.includes(entry.id)
        );
        if (
          owner.building ||
          links.length !== entrances.length ||
          new Set(links.map(({ building }) => building.entryId ?? 'main')).size !==
            entrances.length ||
          !primary ||
          scene.maps.some(
            (map) =>
              map.building?.ownerMapId === owner.id &&
              map.building.structureId === spec.id &&
              !hearthfoldVillageNativeLevels(spec).some(({ id }) => id === map.building.floor)
          )
        )
          failure('separate building doorway');
        const ground = byId.get(primary.ends[1].mapId);
        const layout = (scene.interiorLayouts || []).find(({ areas }) =>
          areas.some(({ mapId }) => mapId === ground.id)
        );
        if (
          links.some((link) => {
            const target = byId.get(link.ends[1].mapId);
            const entry = buildingExteriorDoor(spec, link.building.entryId);
            return (
              (target.id !== ground.id &&
                !layout?.areas.some(({ mapId }) => mapId === target.id)) ||
              Math.abs(
                target.originFeet.y -
                  ground.originFeet.y -
                  buildingLevelElevation(spec, entry.floor)
              ) > 1e-5
            );
          })
        )
          failure('separate building doorway destinations');
        for (const window of (scene.logicalPassages || []).filter(
          (passage) =>
            passage.version === 6 &&
            passage.building.ownerMapId === owner.id &&
            passage.building.structureId === spec.id
        )) {
          const target = byId.get(window.ends[1].mapId);
          if (
            !target ||
            !(scene.interiorLayouts || []).some(
              (layout) =>
                layout.areas.some((area) => area.mapId === ground.id) &&
                layout.areas.some((area) => area.mapId === target.id)
            ) ||
            Math.abs(
              target.originFeet.y -
                ground.originFeet.y -
                buildingLevelElevation(spec, window.building.floor)
            ) > 1e-5
          )
            failure('separate building window');
        }
      }
  } else {
    if (scene.logicalPassages !== undefined) failure('logical cavern passages');
    if (scene.interiorLayouts !== undefined) failure('interior layouts');
    validateCampaignLocations(scene);
    legacyBoard = validateBoard(scene.grid, scene.terrain, scene.version);
    if (
      scene.terrain.geometry?.structures?.some((spec) => spec.building?.interiorMode === 'separate')
    )
      failure('separate building interior requires connected maps');
  }
  const shaftHoles = new Map();
  for (const layout of scene.interiorLayouts || []) {
    if (!layout.connectorFixtureVersion === 4) continue;
    const areaMaps = new Map(layout.areas.map(({ areaId, mapId }) => [areaId, mapId]));
    for (const connection of layout.plan.connections) {
      const flight =
        layout.connectorFixtureVersion === 4 &&
        ['stairs', 'spiral-stairs', 'ramp'].includes(connection.kind);
      if (
        !['ladder', 'rope'].includes(connection.kind) &&
        !flight &&
        !(layout.connectorFixtureVersion === 4 && connection.kind === 'trap-door')
      )
        continue;
      for (const end of connection.ends) {
        const mapId = areaMaps.get(end.areaId);
        const hole = boards
          .get(mapId)
          .geometry?.getVolume(
            `${end.areaId}:${flight ? 'stairs' : 'shaft'}:opening:${connection.id}`
          );
        if (!hole?.throughTerrain) continue;
        if (!shaftHoles.has(mapId)) shaftHoles.set(mapId, []);
        shaftHoles.get(mapId).push(hole.bounds);
      }
    }
  }
  const hatches = [
    ...plannedInteriorHatches(scene, (id) => boards.get(id)?.geometry),
    ...nativeGatehouseHatches(scene),
  ];
  if (!Array.isArray(scene.creatures) || scene.creatures.length > 2000) failure('creature list');
  const ids = new Set();
  const placedCharacterIds = new Set();
  const placeholders = [];
  const occupiedBunks = new Set();
  for (const creature of scene.creatures) {
    const board = legacyBoard || boards.get(creature?.mapId);
    if (!board) failure('creature map reference');
    const { grid, inside, terrain, geometry, feetPerWorld } = board;
    if (
      !record(creature) ||
      !identifier(creature.id) ||
      ids.has(creature.id) ||
      !getCharacterDefinition(creature.type) ||
      !integer(creature.instanceNumber, 1, 1000000000) ||
      !name(creature.name) ||
      !['automatic', 'character', 'custom'].includes(creature.nameMode) ||
      (creature.characterId !== null && !identifier(creature.characterId)) ||
      !inside(creature.gridX, creature.gridY) ||
      !finite(creature.facingAngle) ||
      !record(creature.movement) ||
      (creature.allegiance !== undefined && !TARGET_ALLEGIANCES.includes(creature.allegiance)) ||
      (creature.creatureType !== undefined &&
        !TARGET_CREATURE_TYPES.includes(creature.creatureType)) ||
      (creature.creatureSize !== undefined &&
        !TARGET_CREATURE_SIZES.includes(creature.creatureSize)) ||
      !['walk', 'run'].includes(creature.movement.mode) ||
      !['default', 'drunk'].includes(creature.movement.type) ||
      (creature.movement.squeezing !== undefined &&
        typeof creature.movement.squeezing !== 'boolean') ||
      (creature.characterId === null && !finite(creature.movement.speed, 0, 1000)) ||
      !record(creature.pose) ||
      !['ground', 'wall', 'flight', 'ledge', 'grip', 'swim', 'burrow'].includes(
        creature.pose.kind
      ) ||
      !vector(creature.pose.world)
    )
      failure('creature identity or position');
    validateSavedPlacement(creature);
    if (['swim', 'burrow'].includes(creature.pose.kind) && movementRules.walking !== 'physical')
      failure('physical movement-medium profile');
    if (creature.pose.bunk) {
      const bunk = placedBunk({ grid, terrain }, creature.pose.bunk);
      const tile = grid.tileWorldSize;
      if (
        !bunk ||
        creature.gridX !== Math.floor(creature.pose.bunk.world.x / tile) ||
        creature.gridY !== Math.floor(creature.pose.bunk.world.z / tile) ||
        Math.abs(creature.pose.world.y - creature.pose.bunk.world.y) > tile * 0.05
      )
        failure('bunk bed attachment');
      const key = `${creature.mapId ?? 'map-main'}:${terrain.placeables.indexOf(bunk)}:${creature.pose.bunk.level}`;
      if (occupiedBunks.has(key)) failure('occupied bunk');
      occupiedBunks.add(key);
    }
    if (
      creature.pose.kind === 'ledge' &&
      (scene.version !== 3 ||
        !isOpeningHoldValid(
          scene.maps,
          [
            ...(scene.connections || []),
            ...(scene.logicalPassages || [])
              .filter((passage) => passage.version === 6 && passage.kind === 'window')
              .map(mappedWindowConnection),
          ],
          creature,
          (id) => boards.get(id)?.geometry
        ))
    )
      failure('physical opening/ledge attachment');
    if (
      scene.version === 3 &&
      creature.pose.kind !== 'wall' &&
      (Math.floor(creature.pose.world.x / grid.tileWorldSize) !== creature.gridX ||
        Math.floor(creature.pose.world.z / grid.tileWorldSize) !== creature.gridY)
    )
      failure('creature local grid position');
    if (
      creature.pose.kind === 'grip' &&
      (scene.version !== 3 ||
        !isSurfaceGripValid(
          scene.maps,
          creature,
          (id) => boards.get(id)?.geometry,
          scene.connections || []
        ))
    )
      failure('physical wall grip attachment');
    if (
      scene.version === 3 &&
      creature.pose.kind === 'ground' &&
      !geometry &&
      Math.abs(
        creature.pose.world.y -
          terrain.heights[creature.gridY][creature.gridX] * terrain.worldElevationUnit
      ) > 1e-4
    )
      failure('creature floor support');
    if (creature.fallTraits !== undefined) {
      validateMovementEffects({ fallTraits: creature.fallTraits });
    }
    if (
      creature.pose.kind === 'flight' &&
      !geometry &&
      (movementRules.walking === 'physical'
        ? creature.pose.world.y <
          terrain.heights[creature.gridY][creature.gridX] * terrain.worldElevationUnit - 1e-7
        : creature.pose.world.y <=
          terrain.heights[creature.gridY][creature.gridX] * terrain.worldElevationUnit + 1e-7)
    ) {
      failure('flight altitude');
    }
    if (['swim', 'burrow'].includes(creature.pose.kind)) {
      const native =
        geometry ??
        new TerrainGeometry({
          widthFeet: grid.cols * 5,
          depthFeet: grid.rows * 5,
          getTerrainHeightFeet: (x, z) =>
            terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] *
            terrain.worldElevationUnit *
            feetPerWorld,
        });
      const actor = {
        ...creature,
        world: creature.pose.world,
        movementSettings: creature.movement,
      };
      const context = createMediumMovementContext(
        {
          cols: grid.cols,
          rows: grid.rows,
          placedTokens: [],
          spatial: { tileWorldSize: grid.tileWorldSize, elevationUnit: terrain.worldElevationUnit },
          terrainEngine: {
            geometry: native,
            save: () => ({ ...terrain, biomeKey: terrain.biome }),
          },
        },
        actor,
        creature.pose.kind,
        { ruleset }
      );
      if (
        !context.clear({
          x: actor.world.x * feetPerWorld,
          y: actor.world.y * feetPerWorld,
          z: actor.world.z * feetPerWorld,
        })
      )
        failure('creature movement-medium clearance');
    }
    if (geometry) {
      const dimensions = getTokenBodyDimensions(
        {
          ...creature,
          characterSheetId: creature.characterId,
          movementSettings: creature.movement,
          flightActive: creature.pose.kind === 'flight',
          surfaceHold: creature.pose.kind === 'grip' ? creature.pose.grip : undefined,
          openingHold: creature.pose.kind === 'ledge' ? creature.pose : undefined,
        },
        creature.characterId ? library.get(creature.characterId) : null
      );
      const { world } = creature.pose;
      const x = world.x * feetPerWorld,
        z = world.z * feetPerWorld;
      const y = world.y * feetPerWorld;
      if (creature.pose.kind === 'ground') {
        let support = geometry.findSupport(x, z, {
          belowFeet: y + 1e-5,
          clearanceFeet: dimensions.height,
          surfaceId: creature.pose.surfaceId ?? null,
        });
        for (const hatch of hatches) {
          if (hatch.mapId !== creature.mapId) continue;
          const candidate = plannedHatchSupport(hatch, { grid, terrain }, geometry, world, {
            surfaceId: creature.pose.surfaceId ?? null,
            clearanceFeet: dimensions.height,
          });
          if (candidate && (!support || candidate.heightFeet > support.heightFeet + 1e-6))
            support = candidate;
        }
        if (!support || Math.abs(support.heightFeet - y) > 1e-4) failure('creature floor support');
      } else if (creature.pose.kind === 'flight') {
        const radius = dimensions.width / 2;
        const inset = 1e-5;
        const square =
          movementRules.walking === 'physical'
            ? {
                min: { x: x - radius, y, z: z - radius },
                max: { x: x + radius, y: y + dimensions.height, z: z + radius },
              }
            : {
                min: { x: creature.gridX * 5 + inset, y, z: creature.gridY * 5 + inset },
                max: {
                  x: (creature.gridX + 1) * 5 - inset,
                  y: y + dimensions.height,
                  z: (creature.gridY + 1) * 5 - inset,
                },
              };
        const inShaft = shaftHoles
          .get(creature.mapId)
          ?.some(
            (hole) =>
              x - radius > hole.min.x + 1e-6 &&
              x + radius < hole.max.x - 1e-6 &&
              z - radius > hole.min.z + 1e-6 &&
              z + radius < hole.max.z - 1e-6
          );
        if (
          !geometry.isSpaceClear(square) &&
          (!inShaft ||
            !geometry.isSpaceClear({
              min: { x: x - radius, y, z: z - radius },
              max: { x: x + radius, y: y + dimensions.height, z: z + radius },
            }))
        )
          failure('flight clearance');
        const body = inShaft
          ? {
              min: { x: x - radius, y, z: z - radius },
              max: { x: x + radius, y: y + dimensions.height, z: z + radius },
            }
          : square;
        if (
          hatches.some(
            (hatch) =>
              hatch.mapId === creature.mapId &&
              !hatch.open &&
              boundsIntersectSolid(body, hatch.bounds, 1e-6)
          )
        )
          failure('flight clearance');
      }
    }
    if (creature.characterId) {
      if (placedCharacterIds.has(creature.characterId)) failure('duplicate character placement');
      placedCharacterIds.add(creature.characterId);
      const character = library.get(creature.characterId);
      if (creature.name !== character.name || creature.nameMode !== 'character')
        failure('shared character names');
    } else if (creature.nameMode === 'character') failure('unlinked character name');
    if (creature.pose.kind === 'wall') {
      const wall = creature.pose.wall;
      if (
        !record(wall) ||
        !record(wall.face) ||
        ![wall.face.low, wall.face.high].every(
          (cell) => record(cell) && inside(cell.gridX, cell.gridY) && finite(cell.height)
        ) ||
        Math.abs(wall.face.low.gridX - wall.face.high.gridX) +
          Math.abs(wall.face.low.gridY - wall.face.high.gridY) !==
          1 ||
        wall.face.high.height <= wall.face.low.height ||
        !finite(wall.loopClock, 0) ||
        !finite(wall.loopOriginY) ||
        !['climbWall', 'climbWallDown'].includes(wall.loopClip) ||
        !['climbWall', 'climbWallDown', 'ledgeHang'].includes(wall.clip) ||
        [wall.face.low, wall.face.high].some(
          (cell) => Math.abs(terrain.heights[cell.gridY][cell.gridX] - cell.height) > 1e-6
        )
      )
        failure('stable wall/ledge attachment');
    }
    ids.add(creature.id);
    placeholders.push({
      id: creature.id,
      characterSheetId: creature.characterId,
      ...(creature.pose.kind === 'flight' ? { flightActive: true } : {}),
    });
  }
  const counters = scene.tokenCounters;
  if (
    !record(counters) ||
    !integer(counters.nextId, 0, Number.MAX_SAFE_INTEGER) ||
    !Array.isArray(counters.types) ||
    new Set(counters.types.map((row) => row?.[0])).size !== counters.types.length ||
    counters.types.some(
      (row) =>
        !Array.isArray(row) ||
        row.length !== 2 ||
        !getCharacterDefinition(row[0]) ||
        !integer(row[1], 0, 1000000000)
    )
  )
    failure('creature naming counters');
  const byType = new Map(counters.types);
  for (const creature of scene.creatures) {
    const number = /^token-(\d+)$/.exec(creature.id);
    if (
      (number && Number(number[1]) > counters.nextId) ||
      (byType.get(creature.type) ?? -1) < creature.instanceNumber
    )
      failure('creature naming counters');
  }
  const camera = scene.version === 3 ? scene.view.camera : scene.camera;
  validateCamera(camera);
  if (scene.version === 3 && scene.view.cameras !== undefined) {
    if (!Array.isArray(scene.view.cameras) || scene.view.cameras.length > boards.size)
      failure('map camera history');
    const cameras = new Set();
    for (const entry of scene.view.cameras) {
      if (!record(entry) || !boards.has(entry.mapId) || cameras.has(entry.mapId))
        failure('map camera references');
      cameras.add(entry.mapId);
      validateCamera(entry.camera);
    }
  }
  const selection = scene.version === 3 ? scene.view.focusTokenId : scene.selection;
  if (selection !== null && !ids.has(selection)) failure('selected creature');
  if (
    scene.version === 3 &&
    selection !== null &&
    scene.creatures.find((creature) => creature.id === selection).mapId !== scene.view.mapId
  )
    failure('focused creature map');
  restoreCombat(scene.combat, placeholders, library);
  for (const effect of scene.combat.effects || []) {
    if (effect.mapId === undefined) continue;
    const validMap =
      scene.version === 3
        ? scene.maps.some(
            (map) =>
              map.id === effect.mapId &&
              (effect.locationId === undefined || mapLocationId(map) === effect.locationId)
          )
        : effect.difficultTerrain === true &&
          effect.areaSpace === 'campaign-feet' &&
          effect.mapId === 'map-main';
    if (!validMap) failure('spell effect map');
  }
  if (scene.locations) {
    const locations = new Set(scene.locations.map((location) => location.id));
    for (const effect of scene.combat.effects || [])
      if (
        (!['flight', 'targets'].includes(effect.kind) && effect.locationId === undefined) ||
        (effect.locationId !== undefined && !locations.has(effect.locationId))
      )
        failure('spell effect location');
  }
  if (scene.version === 3 && library && typeof library === 'object')
    sceneGeometryByLibrary.set(
      library,
      new Map(
        [...boards].filter(([, board]) => board.physical).map(([id, board]) => [id, board.physical])
      )
    );
  return scene;
}

export function encodeScene(scene, context) {
  validateScene(scene, context);
  const text = JSON.stringify(scene);
  if (text.length > 16000000) throw new Error('The saved campaign scene exceeds 16 MB');
  return text;
}

export function decodeScene(text, context) {
  if (typeof text !== 'string' || text.length > 16000000) failure('scene data size');
  return validateScene(JSON.parse(text), context);
}
import { mapLocationId, validateCampaignLocations } from './CampaignLocations.js';
import { mappedWindowConnection, validateLogicalPassages } from './CampaignLogicalPassages.js';
import {
  hearthfoldVillageNativeLevels,
  getHearthfoldVillageSupport,
} from '../config/assets/HearthfoldVillageAssets.js';
