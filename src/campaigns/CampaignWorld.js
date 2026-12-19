import { validateScene, validateMapBoard, freezeSceneData } from './CampaignScene.js';
import { validateMovementRules } from '../entities/creatures/movement/movementRules.js';
import { TerrainGeometry } from '../terrain/TerrainGeometry.js';
import { boundsIntersectSolid } from '../terrain/ConvexGeometry.js';
import { blocksCreatureMovement } from '../terrain/PlaceableCollision.js';
import { MAX_STEP_HEIGHT_FEET } from '../config/TokenMovementConfig.js';
import { getHearthfoldVillageSupport } from '../config/assets/HearthfoldVillageAssets.js';
import { planConnection, connectionEntryDistance } from './CampaignConnections.js';
import { doorwayArrivalCamera } from './CampaignConnectionGeometry.js';
import {
  localWorldToCampaign,
  campaignToLocalWorld,
  campaignFeetBounds,
  campaignToMapFeet,
  mapFeetToCampaign,
} from './CampaignCoordinates.js';
import { isOpeningHoldValid } from './CampaignOpeningClimb.js';
import { isSurfaceGripValid, openingSurfaceGrip } from './CampaignSurfaceClimb.js';
import {
  plannedHatchSupport,
  plannedInteriorHatches,
  hatchMapBounds,
} from './InteriorShaftGeometry.js';
import { interiorStairLayout, stairPointToUpper } from './InteriorStairGeometry.js';

import { createInteriorExteriorWalls } from './InteriorExteriorWalls.js';

import { DEFAULT_LOCATION_ID, mapLocationId } from './CampaignLocations.js';
import {
  alderMappedDoorPanel,
  doorLeafCells,
  logicalDoorwayOccupied,
  physicalDoorCells,
} from './CampaignDoors.js';
import { castleHatchPanel, isHearthfoldCastleHatch } from './HearthfoldCellarHatch.js';
import { castleShaftOpeningId, castleStairLayout } from './HearthfoldMappedStair.js';
import { hearthfoldPortcullis, hearthfoldPortcullisGroups } from './HearthfoldGatehouse.js';
import { outdoorWallAccesses, planOutdoorWallAccess } from './OutdoorWallAccess.js';
import { nativeGatehouseRoofs } from './HearthfoldGatehouseRoof.js';
import { logicalPassageElevationFeet, planLogicalPassage } from './CampaignLogicalPassageTravel.js';
import {
  mappedWindowConnection,
  mappedWindowView,
  logicalBuildingDoorView,
  portalPassageEntries,
} from './CampaignLogicalPassages.js';
import {
  mapGeometryObstacles,
  mapSolidToCampaign,
  localMapSupport,
  supportBelowMaps,
  physicalCreatureSight,
  physicalSegmentSight,
} from './PhysicalMapQueries.js';

const copy = (value) => JSON.parse(JSON.stringify(value));
const finitePoint = (value) =>
  value !== null &&
  typeof value === 'object' &&
  ['x', 'y', 'z'].every((axis) => Number.isFinite(value[axis]));

function plannedHatchOccupied(world, hatch, creatures, opening) {
  const upper = world.getMapSnapshot(hatch.mapId);
  const lower = world.getMapSnapshot(hatch.lowerMapId);
  for (const creature of creatures) {
    const position = world.toCampaignPosition(creature.mapId, creature.pose.world);
    let local;
    if (world.sharesLocation(creature.mapId, upper.id)) {
      local = campaignToMapFeet(upper, position);
    } else if (!opening && world.sharesLocation(creature.mapId, lower.id)) {
      const lowerPoint = campaignToMapFeet(lower, position);
      local = {
        ...(hatch.projection
          ? stairPointToUpper(hatch.flight, lowerPoint)
          : {
              x: hatch.upper.xFeet + lowerPoint.x - hatch.lower.xFeet,
              z: hatch.upper.zFeet + lowerPoint.z - hatch.lower.zFeet,
            }),
        y: position.y - upper.originFeet.y,
      };
    } else continue;
    if (opening) {
      if (
        creature.pose.kind === 'ground' &&
        Math.abs(local.y - hatch.bounds.max.y) <= 1e-5 &&
        local.x > hatch.bounds.min.x + 1e-6 &&
        local.x < hatch.bounds.max.x - 1e-6 &&
        local.z > hatch.bounds.min.z + 1e-6 &&
        local.z < hatch.bounds.max.z - 1e-6
      )
        return true;
    } else if (
      local.x + 0.5 > hatch.bounds.min.x + 1e-6 &&
      local.x - 0.5 < hatch.bounds.max.x - 1e-6 &&
      local.z + 0.5 > hatch.bounds.min.z + 1e-6 &&
      local.z - 0.5 < hatch.bounds.max.z - 1e-6 &&
      local.y < hatch.bounds.max.y - 1e-6 &&
      local.y + 5 > hatch.bounds.min.y + 1e-6
    )
      return true;
  }
  return false;
}

export function focusCampaignSceneView(view, tokenId, mapId, position, doorway = undefined) {
  const cameras = new Map((view.cameras || []).map(({ mapId: id, camera }) => [id, copy(camera)]));
  cameras.set(view.mapId, copy(view.camera));
  const previous = cameras.get(mapId);
  const camera = doorway
    ? doorwayArrivalCamera(view.camera, position, doorway)
    : { ...copy(previous || view.camera), target: { ...position } };
  if (!previous && !doorway) camera.zoom = 1;
  cameras.set(mapId, camera);
  return {
    ...view,
    mapId,
    focusTokenId: tokenId,
    camera,
    cameras: [...cameras].map(([id, value]) => ({ mapId: id, camera: value })),
  };
}

export default class CampaignWorld {
  static fromScene(scene, context) {
    return new CampaignWorld(scene, context);
  }

  constructor(scene, context) {
    validateScene(scene, context);
    this._context = context;
    this._geometries = new Map();
    this._exteriorCavernWalls = new Map();
    this._loadedGeometryRevisions = new WeakMap();
    this._mapSnapshots = new WeakMap();
    this._obstacleCache = new Map();
    this._locationObstacles = new Map();
    this._mapRevision = 0;
    if (scene.version === 3) {
      this._scene = copy(scene);
      this._mapsById = new Map(this._scene.maps.map((map) => [map.id, map]));
      return;
    }
    const saved = copy(scene);
    this._scene = {
      version: 3,
      ruleset: saved.ruleset,
      ...(saved.movementRules ? { movementRules: copy(saved.movementRules) } : {}),
      maps: [
        {
          id: 'map-main',
          name: 'Main map',
          originFeet: { x: 0, y: 0, z: 0 },
          quarterTurns: 0,
          base: 'ground',
          grid: saved.grid,
          terrain: saved.terrain,
        },
      ],
      creatures: saved.creatures.map((creature) => ({ ...creature, mapId: 'map-main' })),
      tokenCounters: saved.tokenCounters,
      combat: saved.combat,
      view: {
        mapId: 'map-main',
        focusTokenId: saved.selection,
        camera: saved.camera,
      },
    };
    const scale = 5 / saved.grid.tileWorldSize;
    const scalePoint = (point) => ({ x: point.x * scale, y: point.y * scale, z: point.z * scale });
    const scaleArea = (area) => {
      area.origin = scalePoint(area.origin);
      for (const key of ['size', 'width', 'height']) area[key] *= scale;
    };
    for (const effect of this._scene.combat.effects || []) {
      // Campaign-targeted terrain is already in feet, even in a legacy scene.
      if (effect.area && effect.areaSpace !== 'campaign-feet') scaleArea(effect.area);
      if (effect.difficultTerrain) {
        effect.areaSpace = 'campaign-feet';
        if (!effect.followCaster) effect.mapId = 'map-main';
      }
      if (effect.kind === 'point') effect.origin = scalePoint(effect.origin);
    }
    for (const group of this._scene.combat.histories) {
      for (const entry of group.entries) {
        if (entry.effectOrigin) entry.effectOrigin = scalePoint(entry.effectOrigin);
        if (entry.effectSnapshot?.area) scaleArea(entry.effectSnapshot.area);
        if (entry.effectSnapshot?.kind === 'point')
          entry.effectSnapshot.origin = scalePoint(entry.effectSnapshot.origin);
        const selection = entry.targetingSelection;
        if (!selection) continue;
        if (selection.area) scaleArea(selection.area);
        for (const key of ['origin', 'aim']) {
          if (selection[key]) selection[key] = scalePoint(selection[key]);
        }
      }
    }
    validateScene(this._scene, context);
    this._mapsById = new Map(this._scene.maps.map((map) => [map.id, map]));
  }

  _map(id) {
    const map = this._mapsById.get(id);
    if (!map) throw new Error(`The campaign map "${id}" does not exist`);
    return map;
  }

  _creature(id) {
    const creature = this._scene.creatures.find((entry) => entry.id === id);
    if (!creature) throw new Error(`The campaign creature "${id}" does not exist`);
    return creature;
  }

  getMap(id) {
    return copy(this._map(id));
  }

  hasSameMapData(world) {
    return ['maps', 'connections', 'logicalPassages', 'locations', 'interiorLayouts'].every(
      (key) => JSON.stringify(this._scene[key]) === JSON.stringify(world._scene[key])
    );
  }

  forkQuery(scene, context) {
    const world = CampaignWorld.fromScene(scene, context);
    for (const [id, map] of world._mapsById) {
      const geometry = this._geometries.get(id);
      if (
        geometry &&
        this._loadedGeometryRevisions.get(geometry) === geometry.revision &&
        JSON.stringify(this._mapsById.get(id)) === JSON.stringify(map)
      ) {
        const compiled = geometry.cloneQuery();
        world._geometries.set(id, compiled);
        world._loadedGeometryRevisions.set(compiled, compiled.revision);
      }
    }
    if (this.hasSameMapData(world))
      for (const [locationId, cached] of this._locationObstacles) {
        if (
          !this._validObstacleSnapshot(cached) ||
          cached.sources.some(
            ({ geometry }) => this._loadedGeometryRevisions.get(geometry) !== geometry.revision
          )
        )
          continue;
        world._locationObstacles.set(locationId, {
          obstacles: cached.obstacles,
          sources: cached.sources.map(({ id }) => {
            const geometry = world._geometry(id);
            return { id, geometry, revision: geometry.revision };
          }),
        });
      }
    return world;
  }

  getMapSnapshot(id) {
    const map = this._map(id);
    if (!this._mapSnapshots.has(map)) this._mapSnapshots.set(map, freezeSceneData(copy(map)));
    return this._mapSnapshots.get(map);
  }

  getDifficultTerrainEffects() {
    const source = this._scene.combat.effects;
    if (source !== this._difficultTerrainEffectsSource || !this._difficultTerrainEffects) {
      this._difficultTerrainEffectsSource = source;
      this._difficultTerrainEffects = freezeSceneData(
        copy((source ?? []).filter((effect) => effect.difficultTerrain === true))
      );
    }
    return this._difficultTerrainEffects;
  }

  getMapGeometry(id) {
    // Shared checkpoint geometry is queried here; edits still belong to the map owner.
    return this._geometry(id);
  }

  listMaps() {
    return this._scene.maps.map(({ id, name }) => ({ id, name }));
  }

  getLocationId(mapId) {
    return mapLocationId(this._map(mapId));
  }

  sharesLocation(firstMapId, secondMapId) {
    return this.getLocationId(firstMapId) === this.getLocationId(secondMapId);
  }

  listLocations() {
    return copy(this._scene.locations || [{ id: DEFAULT_LOCATION_ID, name: 'Main location' }]);
  }

  listLocationMaps(mapId) {
    const locationId = this.getLocationId(mapId);
    return this._scene.maps
      .filter((map) => mapLocationId(map) === locationId)
      .map(({ id, name }) => ({ id, name }));
  }

  addLocation({ id, name, map }) {
    if (!map || this._scene.maps.some((existing) => existing.id === map.id))
      throw new Error('A new campaign location needs a unique initial map');
    const next = this.save();
    if (!next.locations) {
      next.locations = this.listLocations();
      for (const entry of next.maps) entry.locationId = DEFAULT_LOCATION_ID;
      for (const effect of next.combat.effects || [])
        if (effect.locationId === undefined) effect.locationId = DEFAULT_LOCATION_ID;
    }
    next.locations.push({ id, name });
    next.maps.push({ ...copy(map), locationId: id });
    this._commit(next);
  }

  getCreature(id) {
    return copy(this._creature(id));
  }

  _commit(next) {
    validateScene(next, this._context);
    const sameMaps = JSON.stringify(this._scene.maps) === JSON.stringify(next.maps);
    const sameConnections =
      JSON.stringify(this._scene.connections) === JSON.stringify(next.connections);
    const sameLogicalPassages =
      JSON.stringify(this._scene.logicalPassages) === JSON.stringify(next.logicalPassages);
    const sameInteriorLayouts =
      JSON.stringify(this._scene.interiorLayouts) === JSON.stringify(next.interiorLayouts);
    const oldMaps = new Map(this._scene.maps.map((map) => [map.id, map]));
    const kept = new Map();
    for (const map of next.maps) {
      const old = oldMaps.get(map.id),
        cached = this._geometries.get(map.id);
      // Geometry identity also invalidates cached map transforms in movement and projections.
      if (cached && (sameMaps || JSON.stringify(old) === JSON.stringify(map)))
        kept.set(map.id, cached);
    }
    this._scene = next;
    this._mapsById = new Map(next.maps.map((map) => [map.id, map]));
    this._geometries = kept;
    if (!sameMaps || !sameConnections || !sameLogicalPassages || !sameInteriorLayouts) {
      this._mapRevision++;
      this._locationObstacles.clear();
      this._exteriorCavernWalls.clear();
    }
    this._obstacleCache.clear();
  }

  get mapRevision() {
    return this._mapRevision;
  }

  getExteriorInteriorWalls(mapId) {
    const map = this._map(mapId);
    if (map.grid.exteriorWalls !== true) return null;
    if (this._exteriorCavernWalls.has(mapId)) return this._exteriorCavernWalls.get(mapId);
    const passages = this.getLogicalPassages(mapId);
    const openings = passages.flatMap((passage) =>
      (passage.ends || [])
        .filter((end) => end.mapId === mapId && end.side)
        .map((end) => {
          if (passage.version === 6 && passage.kind === 'window')
            return { ...end, window: mappedWindowView(this, passage, mapId) };
          const door = logicalBuildingDoorView(this, passage, mapId);
          return door ? { ...end, door } : end;
        })
    );
    const layout = this._scene.interiorLayouts?.find((entry) =>
      entry.areas.some((area) => area.mapId === mapId)
    );
    const window = passages.find(
      (passage) => passage.version === 6 && passage.ends[1].mapId === mapId
    );
    const binding =
      window ??
      this._scene.logicalPassages.find(
        (passage) =>
          passage.version === 5 &&
          layout?.areas.some((area) => passage.ends.some((end) => end.mapId === area.mapId))
      );
    const spec =
      binding &&
      this._map(binding.building.ownerMapId).terrain.geometry.structures.find(
        (entry) => entry.id === binding.building.structureId
      );
    const profile = spec && getHearthfoldVillageSupport(spec);
    const areaId = layout?.areas.find((area) => area.mapId === mapId)?.areaId;
    const floorId = layout?.plan.areas.find((area) => area.id === areaId)?.floorId;
    const floor =
      window?.building.floor ?? layout?.plan.floors.findIndex((floor) => floor.id === floorId);
    const walls = createInteriorExteriorWalls(map, openings, {
      assetPack: layout?.scenery?.constructedAssetPack,
      wallHeightFeet: profile?.interiorWallHeightFeet?.[floor],
      parapet: profile?.interiorParapetFloors?.includes(floor) ?? false,
      wallHeightZones: profile?.interiorWallHeightZones?.[floor]?.map((zone) => ({
        ...zone,
        xFeet: zone.xFeet + (map.building?.offsetX ?? 0),
        zFeet: zone.zFeet + (map.building?.offsetZ ?? 0),
      })),
    });
    this._exteriorCavernWalls.set(mapId, walls);
    return walls;
  }

  get hasFloorMaps() {
    return this._scene.maps.some((map) => map.base === 'floor');
  }

  getMovementRules() {
    return validateMovementRules(this._scene.movementRules);
  }

  setWalkingMetric(walking) {
    const rules = validateMovementRules({ version: 1, walking });
    if (this._scene.combat.active)
      throw new Error('End combat before changing the walking measurement rules');
    if (
      walking !== 'physical' &&
      this._scene.creatures.some(({ pose }) => ['swim', 'burrow'].includes(pose.kind))
    )
      throw new Error('Leave movement media before changing the walking measurement rules');
    if (
      walking !== 'physical' &&
      this._scene.creatures.some((creature) => creature.pose.grip?.connectionId)
    )
      throw new Error('Finish the ladder hold before changing the walking measurement rules');
    const next = this.save();
    next.movementRules = { ...rules };
    this._commit(next);
  }

  acceptCheckpoint(scene) {
    if (scene?.version !== 3) throw new Error('A connected campaign needs a version-3 checkpoint');
    this._commit(copy(scene));
  }

  addMap(map) {
    const next = this.save();
    next.maps.push({
      ...copy(map),
      ...(next.locations && map.locationId === undefined
        ? { locationId: this.getLocationId(next.view.mapId) }
        : {}),
    });
    this._commit(next);
  }

  addConnection(connection) {
    const next = this.save();
    next.connections = [...(next.connections || []), copy(connection)];
    this._commit(next);
  }

  addLogicalPassage(passage) {
    const next = this.save();
    next.logicalPassages = [...(next.logicalPassages || []), copy(passage)];
    this._commit(next);
  }

  getLogicalPassages(mapId = null) {
    if (mapId !== null) this._map(mapId);
    const retired = new Set(
      this._gatehouseRoofAccess().flatMap((roof) =>
        roof.hatches.map((hatch) => hatch.legacyPassageId)
      )
    );
    const passages = copy(
      (this._scene.logicalPassages || []).filter((passage) => !retired.has(passage.id))
    );
    if (mapId === null) return passages;
    return passages.flatMap((passage) =>
      passage.kind === 'portal'
        ? portalPassageEntries(passage).filter((entry) => entry.ends[0].mapId === mapId)
        : passage.ends.some((end) => end.mapId === mapId)
          ? [passage]
          : []
    );
  }

  getInteriorLayouts() {
    return copy(this._scene.interiorLayouts || []);
  }

  _gatehouseRoofAccess() {
    if (this._gatehouseRoofScene !== this._scene) {
      this._gatehouseRoofs = nativeGatehouseRoofs(this._scene);
      this._gatehouseRoofScene = this._scene;
    }
    return this._gatehouseRoofs;
  }

  getOutdoorWalkAccesses(mapId) {
    this._map(mapId);
    this._outdoorWalkAccesses ??= new Map();
    const cached = this._outdoorWalkAccesses.get(mapId);
    const geometryRevision = this.getMapGeometry(mapId).revision;
    if (cached?.revision === this.mapRevision && cached.geometryRevision === geometryRevision)
      return copy(cached.accesses);
    const accesses = outdoorWallAccesses(this, mapId);
    this._outdoorWalkAccesses.set(mapId, {
      revision: this.mapRevision,
      geometryRevision,
      accesses,
    });
    return copy(accesses);
  }

  planOutdoorWalkAccess(id, actor, options = {}) {
    return planOutdoorWallAccess(this, actor, id, options);
  }

  getPlannedRopeVolumeId(passageId, mapId, { geometry = null } = {}) {
    this._map(mapId);
    for (const layout of this._scene.interiorLayouts || []) {
      const mapping = layout.connections.find((entry) => entry.passageId === passageId);
      const area = layout.areas.find((entry) => entry.mapId === mapId);
      if (!mapping || !area) continue;
      const connection = layout.plan.connections.find((entry) => entry.id === mapping.connectionId);
      if (connection?.kind !== 'rope' || !connection.ends.some((end) => end.areaId === area.areaId))
        return null;
      const id = `${area.areaId}:shaft:rope:${connection.id}:rope`;
      return (geometry ?? this._geometry(mapId)).getVolume(id)?.operation === 'add' ? id : null;
    }
    return null;
  }

  getPlannedShaftOpening(passageId, mapId, { geometry = null } = {}) {
    this._map(mapId);
    const native = this._gatehouseRoofAccess()
      .flatMap((roof) => roof.hatches)
      .find((hatch) => hatch.id === passageId && hatch.mapId === mapId);
    if (native) return copy(native.opening);
    const shaft = this._scene.logicalPassages?.find(
      (entry) => entry.id === passageId && entry.castleStair
    );
    if (shaft)
      return shaft.ends[1].mapId === mapId
        ? (geometry ?? this._geometry(mapId)).getVolume(castleShaftOpeningId(shaft))
        : null;
    for (const layout of this._scene.interiorLayouts || []) {
      if (!layout.connectorFixtureVersion === 4) continue;
      const mapping = layout.connections.find((entry) => entry.passageId === passageId);
      const area = layout.areas.find((entry) => entry.mapId === mapId);
      if (!mapping || !area) continue;
      const connection = layout.plan.connections.find((entry) => entry.id === mapping.connectionId);
      if (!connection?.ends.some((end) => end.areaId === area.areaId)) return null;
      const shaft =
        ['ladder', 'rope'].includes(connection.kind) ||
        (layout.connectorFixtureVersion === 4 && connection.kind === 'trap-door');
      const stairs =
        layout.connectorFixtureVersion === 4 &&
        ['stairs', 'spiral-stairs', 'ramp'].includes(connection.kind);
      if (!shaft && !stairs) return null;
      const opening = (geometry ?? this._geometry(mapId)).getVolume(
        `${area.areaId}:${shaft ? 'shaft' : 'stairs'}:opening:${connection.id}`
      );
      return opening?.throughTerrain ? copy(opening) : null;
    }
    return null;
  }

  getPlannedStairNavigationPoints(mapId) {
    const map = this._map(mapId);
    const points = [];
    for (const passage of this._scene.logicalPassages ?? []) {
      if (!passage.castleStair || passage.ends[0].mapId !== mapId) continue;
      points.push(...this.getPlannedStairLayout(passage.id).lowerPath.slice(0, -1));
    }
    for (const layout of this._scene.interiorLayouts || []) {
      if (layout.connectorFixtureVersion !== 4) continue;
      const areaId = layout.areas.find((entry) => entry.mapId === mapId)?.areaId;
      if (!areaId) continue;
      for (const connection of layout.plan.connections) {
        if (
          !['stairs', 'spiral-stairs', 'ramp'].includes(connection.kind) ||
          !connection.ends.some((end) => end.areaId === areaId)
        )
          continue;
        const stairs = interiorStairLayout(layout.plan, connection);
        if (stairs.lowerAreaId !== areaId) continue;
        const floor =
          (map.terrain.heights[stairs.lower.zFeet / 5][stairs.lower.xFeet / 5] *
            map.terrain.worldElevationUnit *
            5) /
          map.grid.tileWorldSize;
        points.push(
          ...stairs.lowerPath.slice(0, -1).map((point) => ({ ...point, y: point.y + floor }))
        );
      }
    }
    return points;
  }

  getPlannedStairLayout(passageId) {
    const hatches = this._gatehouseRoofAccess().flatMap((roof) => roof.hatches);
    const native = hatches.find((hatch) => hatch.id === passageId);
    if (native) return copy(native.flight);
    if (hatches.some((hatch) => hatch.legacyPassageId === passageId)) return null;
    const shaft = this._scene.logicalPassages?.find(
      (entry) => entry.id === passageId && entry.castleStair
    );
    if (shaft)
      return castleStairLayout(
        shaft,
        this._map(shaft.ends[0].mapId),
        this._map(shaft.ends[1].mapId)
      );
    for (const layout of this._scene.interiorLayouts || []) {
      if (layout.connectorFixtureVersion !== 4) continue;
      const mapping = layout.connections.find((entry) => entry.passageId === passageId);
      if (!mapping) continue;
      const connection = layout.plan.connections.find((entry) => entry.id === mapping.connectionId);
      if (!['stairs', 'spiral-stairs', 'ramp'].includes(connection?.kind)) return null;
      const flight = interiorStairLayout(layout.plan, connection);
      return {
        ...flight,
        connectionId: connection.id,
        lowerMapId: layout.areas.find(({ areaId }) => areaId === flight.lowerAreaId).mapId,
        upperMapId: layout.areas.find(({ areaId }) => areaId === flight.upperAreaId).mapId,
      };
    }
    return null;
  }

  getInteriorHatches(options = {}) {
    return copy(this._readInteriorHatches(options));
  }

  _readInteriorHatches({ mapId = null, geometry = null } = {}) {
    if (mapId !== null) this._map(mapId);
    if (geometry && mapId === null) throw new Error('Live hatch geometry requires its owning map');
    if (this._hatchIndexScene !== this._scene) {
      this._hatchIndexScene = this._scene;
      this._hasPhysicalHatches =
        (this._scene.connections || []).some(isHearthfoldCastleHatch) ||
        (this._scene.logicalPassages || []).some((entry) => entry.castleStair) ||
        (this._scene.interiorLayouts || []).some(
          (layout) =>
            layout.connectorFixtureVersion === 4 &&
            layout.plan.connections.some((connection) => connection.kind === 'trap-door')
        );
    }
    const native = this._gatehouseRoofAccess()
      .flatMap((roof) => roof.hatches)
      .filter(
        (hatch) =>
          mapId === null || this.sharesLocation(hatch.mapId, mapId) || hatch.lowerMapId === mapId
      );
    if (!this._hasPhysicalHatches) return native;
    const mapIds =
      mapId === null
        ? null
        : new Set(
            this._scene.maps
              .filter((map) => this.sharesLocation(map.id, mapId))
              .map((map) => map.id)
          );
    return [
      ...plannedInteriorHatches(
        this._scene,
        (id) => (id === mapId && geometry ? geometry : this._geometry(id)),
        { mapIds }
      ),
      ...native,
    ];
  }

  planLogicalPassage(id, mapId, localWorld, options = {}) {
    const passage = this.getLogicalPassages(mapId).find((entry) => entry.id === id);
    if (!passage) throw new Error('The cavern passage no longer exists on this map');
    return planLogicalPassage(this, passage, mapId, localWorld, options);
  }

  setDoorState(id, change) {
    if (
      !change ||
      typeof change !== 'object' ||
      !Object.keys(change).length ||
      Object.keys(change).some(
        (key) => !['open', 'locked'].includes(key) || typeof change[key] !== 'boolean'
      )
    )
      throw new Error('A door change requires an open or locked boolean state');
    const next = this.save();
    const connection =
      next.connections?.find((entry) => entry.id === id) ||
      next.logicalPassages?.find((entry) => entry.id === id);
    if (!connection || !['door', 'trap-door'].includes(connection.kind))
      throw new Error('The campaign door no longer exists');
    const open = change.open ?? connection.open === true;
    const locked = change.locked ?? connection.locked === true;
    if (open && locked) throw new Error('Unlock the locked door before opening it');
    const physicalHatch =
      connection.kind === 'trap-door' || isHearthfoldCastleHatch(connection)
        ? this.getInteriorHatches().find((hatch) => hatch.id === id)
        : null;
    if (
      connection.kind === 'trap-door' &&
      !physicalHatch &&
      (this._scene.interiorLayouts || []).some(
        (layout) =>
          layout.connectorFixtureVersion === 4 &&
          layout.connections.some(({ passageId }) => passageId === id)
      )
    )
      throw new Error('The physical hatch no longer has a valid floor opening');
    if (
      physicalHatch &&
      open &&
      connection.open !== true &&
      plannedHatchOccupied(this, physicalHatch, this._scene.creatures, true)
    )
      throw new Error('Move the creature off the hatch before opening it');
    if (!open && connection.open === true && !hearthfoldPortcullis(this, connection)) {
      if (connection.feature) {
        const panels = doorLeafCells(this, connection, { open: false }).map((cell) =>
          this._campaignSolid(this._map(connection.feature.mapId), cell)
        );
        for (const creature of this._scene.creatures) {
          if (!this.sharesLocation(creature.mapId, connection.feature.mapId)) continue;
          const position = this.getCampaignPosition(creature.id);
          const body = {
            min: { x: position.x - 0.5, y: position.y + 1e-5, z: position.z - 0.5 },
            max: { x: position.x + 0.5, y: position.y + 5 - 1e-5, z: position.z + 0.5 },
          };
          if (panels.some((panel) => boundsIntersectSolid(body, panel)))
            throw new Error('A creature is in the doorway; move it before closing the door');
        }
      } else if (
        physicalHatch
          ? plannedHatchOccupied(this, physicalHatch, this._scene.creatures, false)
          : logicalDoorwayOccupied(this, connection, this._scene.creatures)
      )
        throw new Error(
          physicalHatch
            ? 'A creature is in the hatch; move it before closing the trap door'
            : 'A creature is in the doorway; move it before closing the door'
        );
    }
    connection.open = open;
    connection.locked = locked;
    this._commit(next);
    return { id, open, locked };
  }

  getConnections(mapId = null, localWorld = null) {
    if (mapId !== null) this._map(mapId);
    const mappedWindows = (this._scene.logicalPassages || [])
      .filter((passage) => passage.version === 6 && passage.kind === 'window')
      .map(mappedWindowConnection);
    return copy([...(this._scene.connections || []), ...mappedWindows]).filter(
      (connection) =>
        (mapId === null || connection.ends.some((end) => end.mapId === mapId)) &&
        (localWorld === null ||
          connectionEntryDistance(this, connection, mapId, localWorld) <= 5 + 1e-6)
    );
  }

  planConnection(id, mapId, localWorld, options = {}) {
    if (
      this._scene.logicalPassages?.some(
        (passage) => passage.id === id && passage.version === 6 && passage.kind === 'window'
      )
    )
      return this.planLogicalPassage(id, mapId, localWorld, options);
    const connection = this.getConnections().find((entry) => entry.id === id);
    if (!connection) throw new Error('The map connection no longer exists');
    return planConnection(this, connection, mapId, localWorld, options);
  }

  toCampaignPosition(mapId, localWorld) {
    if (!finitePoint(localWorld)) throw new Error('The map-local creature position is invalid');
    return localWorldToCampaign(this._map(mapId), localWorld);
  }

  toMapPosition(mapId, campaignPosition) {
    if (!finitePoint(campaignPosition))
      throw new Error('The campaign creature position is invalid');
    return campaignToLocalWorld(this._map(mapId), campaignPosition);
  }

  getViewTransform(mapId) {
    const map = this._map(mapId);
    return {
      position: this.toMapPosition(mapId, { x: 0, y: 0, z: 0 }),
      yaw: (map.quarterTurns * Math.PI) / 2,
      scale: map.grid.tileWorldSize / 5,
    };
  }

  getCampaignPosition(id) {
    const creature = this._creature(id);
    return this.toCampaignPosition(creature.mapId, creature.pose.world);
  }

  toCampaignFacing(mapId, facingAngle) {
    if (!Number.isFinite(facingAngle)) throw new Error('The map-local creature facing is invalid');
    return facingAngle - (this._map(mapId).quarterTurns * Math.PI) / 2;
  }

  _campaignBounds(map, bounds) {
    return campaignFeetBounds(map, bounds);
  }

  toCampaignBounds(mapId, bounds) {
    if (
      !finitePoint(bounds?.min) ||
      !finitePoint(bounds?.max) ||
      ['x', 'y', 'z'].some((axis) => bounds.min[axis] > bounds.max[axis])
    )
      throw new Error('The map-local obstruction bounds are invalid');
    const map = this._map(mapId);
    const scale = 5 / map.grid.tileWorldSize;
    const scaled = (point) => ({ x: point.x * scale, y: point.y * scale, z: point.z * scale });
    return this._campaignBounds(map, { min: scaled(bounds.min), max: scaled(bounds.max) });
  }

  toCampaignSolid(mapId, cell) {
    return this._campaignSolid(this._map(mapId), cell);
  }

  _geometry(mapId) {
    let geometry = this._geometries.get(mapId);
    if (geometry) return geometry;
    const map = this._map(mapId);
    const board = validateMapBoard(map.grid, map.terrain, map.terrain.geometry ? 2 : 1, map.base);
    geometry =
      board.geometry ||
      new TerrainGeometry({
        widthFeet: map.grid.cols * 5,
        depthFeet: map.grid.rows * 5,
        difficultTerrain: map.terrain.difficultTerrain,
        getTerrainHeightFeet: (x, z) =>
          map.terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] *
          map.terrain.worldElevationUnit *
          board.feetPerWorld,
      });
    this._geometries.set(mapId, geometry);
    this._loadedGeometryRevisions.set(geometry, geometry.revision);
    return geometry;
  }

  _campaignSolid(map, cell) {
    return mapSolidToCampaign(map, cell);
  }

  _validObstacleSnapshot(cached) {
    return cached.sources.every(
      ({ id, geometry, revision }) =>
        this._geometries.get(id) === geometry && geometry.revision === revision
    );
  }

  getObstacles({
    mapId = null,
    geometry: activeGeometry = null,
    coverBounds = null,
    excludeMapId = null,
  } = {}) {
    if (mapId !== null) this._map(mapId);
    if (excludeMapId !== null) this._map(excludeMapId);
    const locationId = this.getLocationId(mapId ?? excludeMapId ?? this._scene.view.mapId);
    const reusable = activeGeometry === null && coverBounds === null && excludeMapId === null;
    if (reusable) {
      const cached = this._locationObstacles.get(locationId);
      if (cached && this._validObstacleSnapshot(cached)) return [...cached.obstacles];
    }
    const obstacles = [];
    for (const map of this._scene.maps) {
      if (!this.sharesLocation(map.id, mapId ?? excludeMapId ?? this._scene.view.mapId)) continue;
      if (map.id === excludeMapId) continue;
      const geometry = activeGeometry && map.id === mapId ? activeGeometry : this._geometry(map.id);
      const exterior = this.getExteriorInteriorWalls(map.id);
      obstacles.push(...mapGeometryObstacles(map, geometry, this._obstacleCache, exterior));
      const cover =
        map.id === mapId && coverBounds !== null ? coverBounds : map.terrain.coverBounds || [];
      for (const bounds of cover) obstacles.push(this.toCampaignBounds(map.id, bounds));
    }
    for (const connection of this._scene.connections || []) {
      if (
        connection.kind !== 'door' ||
        !this.sharesLocation(
          connection.feature.mapId,
          mapId ?? excludeMapId ?? this._scene.view.mapId
        )
      )
        continue;
      const owner = this._map(connection.feature.mapId);
      for (const cell of physicalDoorCells(this, connection, { mapId, geometry: activeGeometry }))
        obstacles.push(this._campaignSolid(owner, cell));
    }
    const referenceMapId = mapId ?? excludeMapId ?? this._scene.view.mapId;
    for (const passage of this._scene.logicalPassages || [])
      for (const end of passage.ends) {
        if (!end.apertureId || !this.sharesLocation(end.mapId, referenceMapId)) continue;
        const { map, cells } = alderMappedDoorPanel(this._map(end.mapId), passage);
        for (const cell of cells) obstacles.push(this._campaignSolid(map, cell));
      }
    for (const { map, cells } of hearthfoldPortcullisGroups(this, referenceMapId))
      for (const cell of cells) obstacles.push(this._campaignSolid(map, cell));
    for (const hatch of this._readInteriorHatches({
      mapId: referenceMapId,
      geometry: mapId === referenceMapId ? activeGeometry : null,
    })) {
      if (hatch.mapped)
        obstacles.push(this._campaignSolid(this._map(hatch.mapId), castleHatchPanel(hatch)));
      if (hatch.nativeCastle || hatch.open) continue;
      if (hatch.projection && hatch.lowerMapId === referenceMapId) {
        const map = this._map(referenceMapId);
        obstacles.push({
          ...campaignFeetBounds(map, hatchMapBounds(hatch, this._map(hatch.mapId), map)),
          layerId: 'ground',
        });
        continue;
      }
      if (!this.sharesLocation(hatch.mapId, referenceMapId)) continue;
      obstacles.push({
        ...campaignFeetBounds(this._map(hatch.mapId), hatch.bounds),
        layerId: 'ground',
      });
    }
    if (reusable) {
      this._locationObstacles.set(locationId, {
        obstacles: freezeSceneData(obstacles),
        sources: this._scene.maps
          .filter((map) => this.getLocationId(map.id) === locationId)
          .map(({ id }) => {
            const geometry = this._geometry(id);
            return { id, geometry, revision: geometry.revision };
          }),
      });
      return [...obstacles];
    }
    return obstacles;
  }

  findLocalSupport(
    mapId,
    world,
    { surfaceId = null, clearanceFeet = 0, geometry: activeGeometry = null } = {}
  ) {
    const map = this._map(mapId);
    const geometry = activeGeometry ?? this._geometry(mapId);
    let best = localMapSupport(map, geometry, world, { surfaceId, clearanceFeet });
    for (const hatch of this._readInteriorHatches({ mapId, geometry })) {
      if (hatch.mapId !== mapId) continue;
      const support = plannedHatchSupport(hatch, map, geometry, world, {
        surfaceId,
        clearanceFeet,
      });
      if (support && (!best || support.heightFeet > best.heightFeet + 1e-6)) best = support;
    }
    return best;
  }

  findSupportBelow(point, { mapId = null, geometry: activeGeometry = null } = {}) {
    if (!finitePoint(point)) throw new Error('Campaign support requires a valid physical position');
    if (mapId !== null) this._map(mapId);
    if (activeGeometry && mapId === null)
      throw new Error('Live support geometry requires its owning map');
    return this._findSupportBelow(
      point,
      mapId ?? this._scene.view.mapId,
      activeGeometry,
      new Set()
    );
  }

  _findSupportBelow(point, mapId, activeGeometry, visited) {
    if (visited.has(mapId)) return null;
    const seen = new Set([...visited, mapId]);
    let best = supportBelowMaps(
      this._scene.maps.filter((map) => this.sharesLocation(map.id, mapId)),
      (id) => this._geometry(id),
      point,
      { mapId, geometry: activeGeometry }
    );
    const hatches = this._readInteriorHatches({ mapId, geometry: activeGeometry });
    for (const hatch of hatches) {
      if (!this.sharesLocation(hatch.mapId, mapId)) continue;
      const map = this._map(hatch.mapId);
      const geometry =
        hatch.mapId === mapId && activeGeometry ? activeGeometry : this._geometry(map.id);
      const local = campaignToLocalWorld(map, point);
      const support = plannedHatchSupport(hatch, map, geometry, local);
      if (!support) continue;
      const positionFeet = localWorldToCampaign(map, { ...local, y: support.heightWorld });
      if (best && positionFeet.y <= best.positionFeet.y + 1e-6) continue;
      best = {
        mapId: map.id,
        world: { ...local, y: support.heightWorld },
        positionFeet,
        surfaceId: support.id,
        layerId: support.layerId,
      };
    }
    const source = this._map(mapId);
    const nativeHatches = this._gatehouseRoofAccess()
      .flatMap((roof) => roof.hatches)
      .filter((hatch) => hatch.mapId === mapId);
    const sourceLocal = campaignToMapFeet(source, point);
    for (const hatch of nativeHatches) {
      if (
        (!hatch.open && sourceLocal.y + 5 > hatch.bounds.min.y + 1e-6) ||
        sourceLocal.x < hatch.bounds.min.x + 0.5 + 1e-6 ||
        sourceLocal.x > hatch.bounds.max.x - 0.5 - 1e-6 ||
        sourceLocal.z < hatch.bounds.min.z + 0.5 + 1e-6 ||
        sourceLocal.z > hatch.bounds.max.z - 0.5 - 1e-6
      )
        continue;
      const { center, lowerCenter, cosine, sine } = hatch.projection;
      const dx = sourceLocal.x - center.x,
        dz = sourceLocal.z - center.z;
      const target = this._map(hatch.lowerMapId);
      const targetPoint = mapFeetToCampaign(target, {
        x: lowerCenter.x + dx * cosine + dz * sine,
        y: point.y - target.originFeet.y,
        z: lowerCenter.z - dx * sine + dz * cosine,
      });
      const support = this._findSupportBelow(targetPoint, target.id, null, seen);
      if (
        !support ||
        support.positionFeet.y > point.y + 1e-6 ||
        (best && support.positionFeet.y <= best.positionFeet.y + 1e-6) ||
        !this._shaftColumnClear(mapId, point, support.positionFeet.y, point.y, {
          geometry: activeGeometry,
        }) ||
        !this._shaftColumnClear(target.id, targetPoint, support.positionFeet.y, point.y)
      )
        continue;
      const column = (id, position) => ({
        mapId: id,
        x: position.x,
        z: position.z,
        bottomFeet: support.positionFeet.y,
        topFeet: point.y,
      });
      best = {
        ...support,
        sourcePositionFeet: { x: point.x, y: support.positionFeet.y, z: point.z },
        shaftColumns: [
          column(mapId, point),
          ...(support.shaftColumns || [column(target.id, targetPoint)]),
        ],
      };
    }
    const fitted = hatches.filter((hatch) => hatch.mapped && hatch.mapId === mapId && hatch.open);
    const planned = source.grid.plannedInterior === true && source.terrain.geometry?.version === 4;
    if (!planned && !fitted.length) return best;
    const sourceGeometry = activeGeometry ?? this._geometry(mapId);
    const local = campaignToMapFeet(source, point);
    const radius = 0.5;
    // Project through the well, not through its approach square. Only this
    // opening joins the two coordinate frames for falls and landing support.
    const drops = fitted.map((hatch) => ({
      hole: this.getPlannedShaftOpening(hatch.id, mapId, { geometry: sourceGeometry }),
      targetId: hatch.lowerMapId,
      dx: hatch.lower.xFeet - hatch.upper.xFeet,
      dz: hatch.lower.zFeet - hatch.upper.zFeet,
      stair: hatch.id,
    }));
    for (const layout of (planned && this._scene.interiorLayouts) || []) {
      const sourceArea = layout.areas.find((entry) => entry.mapId === mapId)?.areaId;
      if (!sourceArea) continue;
      for (const connection of layout.plan.connections) {
        const flight =
          layout.connectorFixtureVersion === 4 &&
          ['stairs', 'spiral-stairs', 'ramp'].includes(connection.kind)
            ? interiorStairLayout(layout.plan, connection)
            : null;
        if (
          !['ladder', 'rope'].includes(connection.kind) &&
          !flight &&
          !(
            layout.connectorFixtureVersion === 4 &&
            connection.kind === 'trap-door' &&
            hatches.some(
              (hatch) =>
                hatch.id ===
                  layout.connections.find(({ connectionId }) => connectionId === connection.id)
                    ?.passageId &&
                (hatch.open ||
                  point.y + 5 <= this._map(hatch.mapId).originFeet.y + hatch.bounds.min.y + 1e-6)
            )
          )
        )
          continue;
        const first = connection.ends.find((end) => end.areaId === sourceArea);
        const second = connection.ends.find((end) => end.areaId !== sourceArea);
        if (!first || !second) continue;
        const hole = sourceGeometry.getVolume(
          `${sourceArea}:${flight ? 'stairs' : 'shaft'}:opening:${connection.id}`
        );
        const targetId = layout.areas.find((entry) => entry.areaId === second.areaId)?.mapId;
        if (!targetId || seen.has(targetId)) continue;
        const sourceFloor = logicalPassageElevationFeet(source, first);
        const targetFloor = logicalPassageElevationFeet(this._map(targetId), second);
        if (targetFloor >= sourceFloor - 1e-6) continue;
        const lowerExit = flight?.lowerPath.at(-1);
        const upperExit = flight?.upperPath.at(-1);
        drops.push({
          hole,
          targetId,
          dx: flight ? lowerExit.x - upperExit.x : second.xFeet - first.xFeet,
          dz: flight ? lowerExit.z - upperExit.z : second.zFeet - first.zFeet,
          ramp:
            flight && connection.kind === 'ramp'
              ? `${second.areaId}:stairs:${connection.id}:ramp`
              : null,
        });
      }
    }
    for (const { hole, targetId, dx, dz, ramp, stair } of drops) {
      if (
        !hole?.throughTerrain ||
        seen.has(targetId) ||
        local.x < hole.bounds.min.x + radius + 1e-6 ||
        local.x > hole.bounds.max.x - radius - 1e-6 ||
        local.z < hole.bounds.min.z + radius + 1e-6 ||
        local.z > hole.bounds.max.z - radius - 1e-6
      )
        continue;
      const target = this._map(targetId);
      const targetPoint = mapFeetToCampaign(target, {
        x: local.x + dx,
        y: point.y - target.originFeet.y,
        z: local.z + dz,
      });
      const support = this._findSupportBelow(targetPoint, targetId, null, seen);
      if (!support || support.positionFeet.y > point.y + 1e-6) continue;
      if (best && support.positionFeet.y <= best.positionFeet.y + 1e-6) continue;
      const targetLocal = campaignToMapFeet(target, targetPoint);
      const bottom = support.positionFeet.y;
      const stepped =
        support.mapId === targetId &&
        ((ramp && support.surfaceId === ramp) ||
          (stair &&
            (support.surfaceId?.startsWith(`${stair}:step-`) ||
              support.surfaceId === `${stair}:landing`)));
      const clearColumn = (geometry, x, z, originY, onSlope = false) => {
        const bounds = {
          min: { x: x - radius, y: bottom - originY + 1e-6, z: z - radius },
          max: { x: x + radius, y: point.y - originY + 5, z: z + radius },
        };
        return onSlope
          ? geometry.isGroundSpaceClear(bounds, bottom - originY + MAX_STEP_HEIGHT_FEET)
          : geometry.isSpaceClear(bounds);
      };
      const clearSharedColumn = (id, position, geometry = null, onSlope = false) => {
        const body = {
          min: { x: position.x - radius, y: bottom + 1e-6, z: position.z - radius },
          max: { x: position.x + radius, y: point.y + 5, z: position.z + radius },
        };
        for (const map of this._scene.maps) {
          if (!this.sharesLocation(map.id, id)) continue;
          const localPosition = campaignToMapFeet(map, position);
          const minX = Math.floor((localPosition.x - radius) / 5);
          const maxX = Math.floor((localPosition.x + radius - 1e-6) / 5);
          const minZ = Math.floor((localPosition.z - radius) / 5);
          const maxZ = Math.floor((localPosition.z + radius - 1e-6) / 5);
          if (
            map.terrain.placeables.some(
              (entry) =>
                blocksCreatureMovement(entry) &&
                entry.gridX >= minX &&
                entry.gridX <= maxX &&
                entry.gridY >= minZ &&
                entry.gridY <= maxZ
            )
          )
            return false;
        }
        const obstacles = this.getObstacles({
          mapId: id,
          geometry,
          ...(onSlope ? { excludeMapId: id } : {}),
        });
        if (onSlope)
          for (const bounds of this._map(id).terrain.coverBounds || [])
            obstacles.push(this.toCampaignBounds(id, bounds));
        return !obstacles.some((solid) => boundsIntersectSolid(body, solid, 1e-6));
      };
      if (
        !clearColumn(sourceGeometry, local.x, local.z, source.originFeet.y) ||
        !clearColumn(
          this._geometry(targetId),
          targetLocal.x,
          targetLocal.z,
          target.originFeet.y,
          stepped
        ) ||
        !clearSharedColumn(mapId, point, activeGeometry) ||
        !clearSharedColumn(targetId, targetPoint, null, stepped)
      )
        continue;
      const column = (id, position) => ({
        mapId: id,
        x: position.x,
        z: position.z,
        bottomFeet: support.positionFeet.y,
        topFeet: point.y,
      });
      best = {
        ...support,
        sourcePositionFeet: { x: point.x, y: support.positionFeet.y, z: point.z },
        shaftColumns: [
          column(mapId, point),
          ...(support.shaftColumns || [column(targetId, targetPoint)]),
        ],
      };
    }
    return best;
  }

  _shaftColumnClear(
    id,
    position,
    bottom,
    top,
    { geometry: activeGeometry = null, onRamp = false } = {}
  ) {
    const map = this._map(id),
      local = campaignToMapFeet(map, position),
      radius = 0.5;
    const geometry = activeGeometry ?? this._geometry(id);
    const bounds = {
      min: { x: local.x - radius, y: bottom - map.originFeet.y + 1e-6, z: local.z - radius },
      max: { x: local.x + radius, y: top - map.originFeet.y + 5, z: local.z + radius },
    };
    if (
      !(onRamp
        ? geometry.isGroundSpaceClear(bounds, bottom - map.originFeet.y + MAX_STEP_HEIGHT_FEET)
        : geometry.isSpaceClear(bounds))
    )
      return false;
    for (const shared of this._scene.maps) {
      if (!this.sharesLocation(shared.id, id)) continue;
      const at = campaignToMapFeet(shared, position);
      const minX = Math.floor((at.x - radius) / 5),
        maxX = Math.floor((at.x + radius - 1e-6) / 5);
      const minZ = Math.floor((at.z - radius) / 5),
        maxZ = Math.floor((at.z + radius - 1e-6) / 5);
      if (
        shared.terrain.placeables.some(
          (entry) =>
            blocksCreatureMovement(entry) &&
            entry.gridX >= minX &&
            entry.gridX <= maxX &&
            entry.gridY >= minZ &&
            entry.gridY <= maxZ
        )
      )
        return false;
    }
    const body = {
      min: { x: position.x - radius, y: bottom + 1e-6, z: position.z - radius },
      max: { x: position.x + radius, y: top + 5, z: position.z + radius },
    };
    const obstacles = this.getObstacles({
      mapId: id,
      geometry: activeGeometry,
      ...(onRamp ? { excludeMapId: id } : {}),
    });
    if (onRamp)
      for (const cover of map.terrain.coverBounds || [])
        obstacles.push(this.toCampaignBounds(id, cover));
    return !obstacles.some((solid) => boundsIntersectSolid(body, solid, 1e-6));
  }

  isOpeningHoldValid(
    mapId,
    localWorld,
    openingId,
    { mapId: activeMapId = null, geometry = null, creatureSize = 'medium' } = {}
  ) {
    const connections = this.getConnections();
    const connection = connections.find((entry) => entry.id === openingId);
    if (connection && !this.sharesLocation(mapId, connection.feature.mapId)) return false;
    return isOpeningHoldValid(
      this._scene.maps,
      connections,
      { mapId, creatureSize, pose: { kind: 'ledge', world: localWorld, openingId } },
      (id) => (id === activeMapId && geometry ? geometry : this._geometry(id))
    );
  }

  isSurfaceGripValid(
    mapId,
    localWorld,
    grip,
    { mapId: activeMapId = null, geometry = null, creatureSize = 'medium' } = {}
  ) {
    if (!grip || !this.sharesLocation(mapId, grip.mapId)) return false;
    return isSurfaceGripValid(
      this._scene.maps.filter((map) => this.sharesLocation(map.id, mapId)),
      {
        mapId,
        creatureSize,
        pose: { kind: 'grip', world: localWorld, grip },
      },
      (id) => (id === activeMapId && geometry ? geometry : this._geometry(id)),
      this._scene.connections || []
    );
  }

  openingSurfaceGrip(mapId, localWorld, openingId, options = {}) {
    return openingSurfaceGrip(this, mapId, localWorld, openingId, options);
  }

  contains(point, mapId = null) {
    if (!finitePoint(point)) throw new Error('The campaign point is invalid');
    if (mapId === null && this.listLocations().length > 1)
      throw new Error('A physical point requires its location-owning map');
    const source = mapId ?? this._scene.view.mapId;
    return this._scene.maps.some((map) => {
      if (!this.sharesLocation(map.id, source)) return false;
      const local = this.toMapPosition(map.id, point);
      return (
        local.x >= 0 &&
        local.z >= 0 &&
        local.x < map.grid.cols * map.grid.tileWorldSize &&
        local.z < map.grid.rows * map.grid.tileWorldSize
      );
    });
  }

  hasLineOfSight(observerFeet, targetFeet, geometry = {}) {
    if (!finitePoint(observerFeet) || !finitePoint(targetFeet))
      throw new Error('Campaign sight requires valid physical creature positions');
    if (geometry.mapId === undefined && this.listLocations().length > 1)
      throw new Error('Physical sight requires the observer map when locations are independent');
    if (
      geometry.targetMapId !== undefined &&
      !this.sharesLocation(geometry.mapId ?? this._scene.view.mapId, geometry.targetMapId)
    )
      return false;
    const obstacles = geometry.obstacles ?? this.getObstacles(geometry);
    return physicalCreatureSight(observerFeet, targetFeet, obstacles, geometry);
  }

  hasSurfaceLineOfSight(observerFeet, surfaceFeet, geometry = {}) {
    if (!finitePoint(observerFeet) || !finitePoint(surfaceFeet))
      throw new Error('Surface sight requires valid physical positions');
    if (geometry.mapId === undefined && this.listLocations().length > 1)
      throw new Error('Surface sight requires the observer map');
    const eyeHeight = geometry.observerEyeFeet ?? 4;
    if (!Number.isFinite(eyeHeight) || eyeHeight <= 0)
      throw new Error('Surface sight requires a positive eye height');
    const start = { ...observerFeet, y: observerFeet.y + eyeHeight };
    const delta = {
      x: surfaceFeet.x - start.x,
      y: surfaceFeet.y - start.y,
      z: surfaceFeet.z - start.z,
    };
    const length = Math.hypot(delta.x, delta.y, delta.z);
    if (length < 1e-5) return true;
    const end = Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [axis, surfaceFeet[axis] - (delta[axis] / length) * 1e-5])
    );
    const obstacles = geometry.obstacles ?? this.getObstacles(geometry);
    if (!Array.isArray(obstacles)) throw new Error('Surface sight requires physical obstacles');
    return physicalSegmentSight(start, end, obstacles);
  }

  visibleProjections(observerId, viewMapId) {
    this._map(viewMapId);
    const observer = this._creature(observerId);
    if (observer.mapId !== viewMapId)
      throw new Error('The viewing creature is not on this campaign map');
    const eye = this.getCampaignPosition(observerId);
    const geometry = { mapId: viewMapId, obstacles: this.getObstacles({ mapId: viewMapId }) };
    return this._scene.creatures
      .filter(
        (creature) => creature.mapId !== viewMapId && this.sharesLocation(creature.mapId, viewMapId)
      )
      .filter((creature) =>
        this.hasLineOfSight(eye, this.getCampaignPosition(creature.id), geometry)
      )
      .map((creature) => this.projectCreature(creature.id, viewMapId));
  }

  projectCreature(id, viewMapId) {
    const creature = this._creature(id);
    const source = this._map(creature.mapId);
    const view = this._map(viewMapId);
    if (!this.sharesLocation(source.id, view.id))
      throw new Error('Creatures cannot be projected between independent locations');
    return {
      id,
      sourceMapId: source.id,
      viewMapId: view.id,
      projection: source.id !== view.id,
      world: this.toMapPosition(view.id, this.getCampaignPosition(id)),
      facingAngle: creature.facingAngle + ((view.quarterTurns - source.quarterTurns) * Math.PI) / 2,
    };
  }

  transferCreature(id, mapId) {
    const creature = this._creature(id);
    const source = this._map(creature.mapId);
    const target = this._map(mapId);
    if (!this.sharesLocation(source.id, target.id))
      throw new Error('Moving to an independent location requires an explicit DM relocation');
    if (creature.pose.kind === 'wall')
      throw new Error('Finish the wall or ledge hold before transferring between grids');
    if (creature.pose.bunk) throw new Error('Leave the bunk bed before transferring between grids');
    const world = this.toMapPosition(mapId, this.getCampaignPosition(id));
    const next = this.save();
    const moved = next.creatures.find((entry) => entry.id === id);
    moved.mapId = mapId;
    moved.pose.world = world;
    delete moved.pose.surfaceId;
    moved.gridX = Math.floor(world.x / target.grid.tileWorldSize);
    moved.gridY = Math.floor(world.z / target.grid.tileWorldSize);
    moved.facingAngle += ((target.quarterTurns - source.quarterTurns) * Math.PI) / 2;
    if (next.view.focusTokenId === id) next.view.mapId = mapId;
    this._commit(next);
  }

  createView({ mapId = this._scene.view.mapId, focusTokenId = null } = {}) {
    return new CampaignView(this, mapId, focusTokenId);
  }

  save() {
    return copy(this._scene);
  }
}

class CampaignView {
  constructor(world, mapId, focusTokenId) {
    world.getMap(mapId);
    this._world = world;
    this._mapId = mapId;
    this._focusTokenId = null;
    const saved = world.save().view;
    this._initialCamera = copy(saved.camera);
    this._cameras = new Map(
      (saved.cameras || []).map(({ mapId, camera }) => [mapId, copy(camera)])
    );
    this._cameras.set(saved.mapId, copy(saved.camera));
    if (focusTokenId !== null) this.focus(focusTokenId);
  }

  get mapId() {
    return this._focusTokenId === null
      ? this._mapId
      : this._world.getCreature(this._focusTokenId).mapId;
  }

  get focusTokenId() {
    return this._focusTokenId;
  }

  get camera() {
    return copy(this._cameras.get(this.mapId) || this._initialCamera);
  }

  get hasCamera() {
    return this._cameras.has(this.mapId);
  }

  snapshot(camera = this.camera) {
    const cameras = new Map(this._cameras);
    cameras.set(this.mapId, copy(camera));
    return {
      mapId: this.mapId,
      focusTokenId: this.focusTokenId,
      camera: copy(camera),
      cameras: [...cameras].map(([mapId, value]) => ({ mapId, camera: copy(value) })),
    };
  }

  setCamera(camera) {
    const saved = this._world.save();
    saved.view = {
      mapId: this.mapId,
      focusTokenId: this.focusTokenId,
      camera,
    };
    validateScene(saved, this._world._context);
    this._cameras.set(this.mapId, copy(camera));
  }

  showMap(mapId) {
    this._world.getMap(mapId);
    this._mapId = mapId;
    this._focusTokenId = null;
  }

  focus(id) {
    const mapId = id === null ? this.mapId : this._world.getCreature(id).mapId;
    this._mapId = mapId;
    this._focusTokenId = id;
  }
}
