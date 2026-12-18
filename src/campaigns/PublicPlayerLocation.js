import {
  campaignToLocalWorld,
  localWorldToCampaign,
  campaignFeetBounds,
  campaignToMapFeet,
} from './CampaignCoordinates.js';
import { rotateHatchHinge } from './HearthfoldCellarHatch.js';

function localHatchView(map, hatch) {
  const a = campaignToMapFeet(map, hatch.bounds.min);
  const b = campaignToMapFeet(map, hatch.bounds.max);
  return {
    open: hatch.open,
    roof: hatch.roof === true,
    hingeSide: hatch.hingeSide
      ? rotateHatchHinge(hatch.hingeSide, -map.quarterTurns)
      : hatch.hingeAtMinZ
        ? 'minZ'
        : 'maxZ',
    bounds: {
      min: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, Math.min(a[axis], b[axis])])),
      max: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, Math.max(a[axis], b[axis])])),
    },
  };
}
import { TerrainGeometry } from '../terrain/TerrainGeometry.js';
import {
  mapGeometryObstacles,
  mapSolidToCampaign,
  localMapSupport,
  supportBelowMaps,
  physicalCreatureSight,
} from './PhysicalMapQueries.js';
import { isOpeningHoldValid } from './CampaignOpeningClimb.js';
import { isSurfaceGripValid, openingSurfaceGrip } from './CampaignSurfaceClimb.js';
import { createBoxCell, clipCell, createConvexCell } from '../terrain/ConvexGeometry.js';
import { planConnection } from './CampaignConnections.js';
import { plannedHatchSupport } from './InteriorShaftGeometry.js';
import { interiorAreaFootprintPlanes } from './InteriorAreaShape.js';
import { createInteriorExteriorWalls } from './InteriorExteriorWalls.js';
import { HEARTHFOLD_INTERIOR_WALLS } from '../config/assets/HearthfoldAssets.js';
import {
  createExteriorCavernAreaWalls,
  EXTERIOR_CAVERN_WALL_PADDING_FEET,
  publicCavernLayout,
} from './InteriorDungeonWalls.js';
import { CAVERN_FLOOR_LEVEL } from '../terrain/generation/CavernInteriors.js';
import { planOutdoorWallAccess } from './OutdoorWallAccess.js';
import { normalizeDifficultTerrainAreas } from '../terrain/DifficultTerrain.js';

const EMPTY_TERRAIN_AREAS = Object.freeze([]);

export default class PublicPlayerLocation {
  constructor(assets) {
    this.location = assets.location;
    this.maps = new Map(assets.maps.map((map) => [map.id, map]));
    this.connections = assets.connections;
    this.logicalPassages = assets.logicalPassages || [];
    this.doorPanels = assets.doorPanels || [];
    this.outdoorWalkAccesses = assets.outdoorWalkAccesses || [];
    this.geometries = new Map();
    this.exteriorCavernWalls = new Map();
    this.obstacles = new Map();
    this.mapRevision = 0;
    this.difficultTerrainAreas = new Map();
  }

  getNavigationAssets() {
    return {
      location: this.location,
      maps: [...this.maps.values()],
      connections: this.connections,
      logicalPassages: this.logicalPassages,
      doorPanels: this.doorPanels,
      outdoorWalkAccesses: this.outdoorWalkAccesses,
    };
  }

  getMap(id) {
    const map = this.maps.get(id);
    if (!map) throw new Error('The host has not authorized this location area');
    return map;
  }

  getOutdoorWalkAccesses(mapId) {
    this.getMap(mapId);
    return this.outdoorWalkAccesses
      .filter((access) => access.mapId === mapId)
      .map((access) => ({ ...access, pointFeet: { ...access.pointFeet } }));
  }

  planOutdoorWalkAccess(id, actor, options = {}) {
    return planOutdoorWallAccess(this, actor, id, options);
  }

  getMapSnapshot(id) {
    return this.getMap(id);
  }

  setDifficultTerrainAreas(entries) {
    this.difficultTerrainAreas = new Map(
      [...entries]
        .filter(([id]) => this.maps.has(id))
        .map(([id, areas]) => [id, normalizeDifficultTerrainAreas(areas)])
    );
  }

  getDifficultTerrainAreas(id) {
    this.getMap(id);
    return this.difficultTerrainAreas.get(id) ?? EMPTY_TERRAIN_AREAS;
  }

  listMaps() {
    return [...this.maps.values()].map(({ id, name }) => ({ id, name }));
  }

  listLocations() {
    return [this.location];
  }

  getLocationId(id) {
    return this.getMap(id).locationId;
  }

  sharesLocation(a, b) {
    return this.getLocationId(a) === this.getLocationId(b);
  }

  listLocationMaps(id) {
    const location = this.getLocationId(id);
    return this.listMaps().filter((map) => this.getLocationId(map.id) === location);
  }

  get hasFloorMaps() {
    return [...this.maps.values()].some((map) => map.base === 'floor');
  }

  toCampaignPosition(id, point) {
    return localWorldToCampaign(this.getMap(id), point);
  }

  toMapPosition(id, point) {
    return campaignToLocalWorld(this.getMap(id), point);
  }

  toCampaignFacing(id, angle) {
    return angle - (this.getMap(id).quarterTurns * Math.PI) / 2;
  }

  getViewTransform(id) {
    const map = this.getMap(id);
    return {
      position: this.toMapPosition(id, { x: 0, y: 0, z: 0 }),
      yaw: (map.quarterTurns * Math.PI) / 2,
      scale: map.grid.tileWorldSize / 5,
    };
  }

  getMapGeometry(id) {
    let geometry = this.geometries.get(id);
    if (!geometry) {
      const map = this.getMap(id);
      const scale = 5 / map.grid.tileWorldSize;
      geometry = new TerrainGeometry({
        widthFeet: map.grid.cols * 5,
        depthFeet: map.grid.rows * 5,
        difficultTerrain: map.terrain.difficultTerrain,
        terrainThicknessFeet:
          map.floorContext?.terrainThicknessFeet ?? (map.base === 'floor' ? 0.5 : null),
        getTerrainHeightFeet: (x, z) =>
          map.terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] *
          map.terrain.worldElevationUnit *
          scale,
      });
      if (map.terrain.geometry) geometry.load(map.terrain.geometry);
      this.geometries.set(id, geometry);
    }
    return geometry;
  }

  getExteriorCavernWalls(id) {
    const map = this.getMap(id);
    const exterior = map.terrain.exteriorCavern;
    if (!exterior) return null;
    if (this.exteriorCavernWalls.has(id)) return this.exteriorCavernWalls.get(id);
    const plan = publicCavernLayout({
      areaId: exterior.areaId,
      shape: exterior.shape,
      grid: map.grid,
      openings: this.getLogicalPassages(id),
    });
    const area = plan.areas[0];
    const paddingFeet = EXTERIOR_CAVERN_WALL_PADDING_FEET;
    const feetPerLevel = (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize;
    const floorFeet = CAVERN_FLOOR_LEVEL * feetPerLevel;
    const geometry = new TerrainGeometry({
      widthFeet: area.widthFeet + paddingFeet * 2,
      depthFeet: area.depthFeet + paddingFeet * 2,
      getTerrainHeightFeet: () => floorFeet - 100,
    });
    geometry.load(
      createExteriorCavernAreaWalls(plan, area.id, {
        biomeKey: map.terrain.biome,
        seed: map.terrain.seed,
        floorFeet,
        feetPerLevel,
        recipeVersion: exterior.version,
        requireComplete: false,
      })
    );
    const value = {
      geometry,
      paddingFeet,
      areaId: area.id,
      shape: exterior.shape,
      version: exterior.version,
      footprintPlanes: interiorAreaFootprintPlanes(area),
    };
    this.exteriorCavernWalls.set(id, value);
    return value;
  }

  getExteriorInteriorWalls(id) {
    const map = this.getMap(id);
    if (map.grid.exteriorWalls !== true) return this.getExteriorCavernWalls(id);
    if (this.exteriorCavernWalls.has(id)) return this.exteriorCavernWalls.get(id);
    const openings = this.getLogicalPassages(id).filter((entry) => entry.side);
    const walls = createInteriorExteriorWalls(map, openings, {
      wallHeightFeet: map.terrain.exteriorWallHeightFeet,
      assetPack:
        typeof map.terrain.exteriorWallModelKey === 'string' &&
        map.terrain.exteriorWallModelKey === HEARTHFOLD_INTERIOR_WALLS[map.terrain.biome]
          ? 'hearthfold'
          : 'standard',
    });
    this.exteriorCavernWalls.set(id, walls);
    return walls;
  }

  getBuildingFloorRenderContext(id) {
    return this.getMap(id).floorContext ?? null;
  }

  getConnections(mapId = null) {
    if (mapId !== null) this.getMap(mapId);
    return this.connections.filter(
      (connection) => mapId === null || connection.ends.some((end) => end.mapId === mapId)
    );
  }

  getLogicalPassages(mapId = null) {
    if (mapId !== null) this.getMap(mapId);
    return this.logicalPassages.filter((passage) => mapId === null || passage.mapId === mapId);
  }

  getPlannedStairNavigationPoints(mapId) {
    return (this.getMap(mapId).stairNavigationPoints || []).map((point) => ({ ...point }));
  }

  planConnection(id, mapId, localWorld, options = {}) {
    const connection =
      this.getConnections().find((entry) => entry.id === id) ||
      (['down', 'drop'].includes(options.action)
        ? this.getOpeningConnection(mapId, id, options)
        : null);
    if (!connection) throw new Error('The map connection no longer exists');
    return planConnection(this, connection, mapId, localWorld, options);
  }

  getDoorRenderGroups(mapId) {
    const map = this.getMap(mapId);
    const scale = 5 / map.grid.tileWorldSize;
    return this.doorPanels
      .filter((door) => door.render !== false)
      .map((door) => ({
        id: door.id,
        map,
        local: door.mapIds.includes(mapId),
        ...(door.hallDoor
          ? {
              hallDoor: {
                ...door.hallDoor,
                pointFeet: campaignToMapFeet(map, door.hallDoor.pointFeet),
                angleRadians: door.hallDoor.angleRadians + (map.quarterTurns * Math.PI) / 2,
              },
            }
          : {}),
        ...(door.hatch ? { hatch: localHatchView(map, door.hatch) } : {}),
        ...(door.turretDoor
          ? {
              turretDoor: {
                ...door.turretDoor,
                pointFeet: campaignToMapFeet(map, door.turretDoor.pointFeet),
                angleRadians: door.turretDoor.angleRadians + (map.quarterTurns * Math.PI) / 2,
              },
            }
          : {}),
        cells:
          door.hallDoor || door.hatch || door.turretDoor
            ? []
            : door.cells.map((solid) => {
                let cell = createBoxCell(solid);
                for (const plane of solid.planes || []) cell = clipCell(cell, plane);
                if (!cell) throw new Error('The public door panel has empty physical geometry');
                const polygons = cell.faces.map((face) =>
                  face.vertices.map((point) => {
                    const local = this.toMapPosition(mapId, point);
                    return { x: local.x * scale, y: local.y * scale, z: local.z * scale };
                  })
                );
                const result = createConvexCell(polygons, {
                  materialColor: 0x795438,
                  materialStyle: 'timber',
                });
                if (!result) throw new Error('The public door panel cannot be rendered');
                return result;
              }),
      }));
  }

  toCampaignBounds(id, bounds) {
    const map = this.getMap(id);
    const scale = 5 / map.grid.tileWorldSize;
    const scaled = (point) => ({ x: point.x * scale, y: point.y * scale, z: point.z * scale });
    return campaignFeetBounds(map, { min: scaled(bounds.min), max: scaled(bounds.max) });
  }

  toCampaignSolid(id, cell) {
    return mapSolidToCampaign(this.getMap(id), cell);
  }

  getObstacles({ mapId = null, geometry = null, coverBounds = null, excludeMapId = null } = {}) {
    const maps = this.listLocationMaps(mapId || this.viewMapId);
    const result = [];
    for (const { id } of maps) {
      if (id === excludeMapId) continue;
      const map = this.getMap(id);
      result.push(
        ...mapGeometryObstacles(
          map,
          id === mapId && geometry ? geometry : this.getMapGeometry(id),
          this.obstacles,
          this.getExteriorInteriorWalls(id)
        )
      );
      const cover =
        id === mapId && coverBounds !== null ? coverBounds : map.terrain.coverBounds || [];
      for (const bounds of cover) result.push(this.toCampaignBounds(id, bounds));
    }
    return [...result, ...this.doorPanels.flatMap((door) => door.cells)];
  }

  _hatchSupport(map, geometry, point, options) {
    let best = null;
    for (const door of this.doorPanels) {
      if (!door.hatch || door.hatch.open || !door.mapIds.includes(map.id)) continue;
      const support = plannedHatchSupport(
        { id: door.id, ...localHatchView(map, door.hatch) },
        map,
        geometry,
        point,
        options
      );
      if (support && (!best || support.heightFeet > best.heightFeet)) best = support;
    }
    const scale = 5 / map.grid.tileWorldSize;
    for (const passage of this.logicalPassages) {
      if (passage.mapId !== map.id || passage.kind !== 'trap-door' || passage.open) continue;
      const panel = this.doorPanels.find((entry) => entry.id === passage.id);
      if (!panel?.mapIds.includes(map.id)) continue;
      for (const cell of panel.cells) {
        if (cell.planes) continue;
        const a = campaignToLocalWorld(map, cell.min);
        const b = campaignToLocalWorld(map, cell.max);
        const bounds = {
          min: Object.fromEntries(
            ['x', 'y', 'z'].map((axis) => [axis, Math.min(a[axis], b[axis]) * scale])
          ),
          max: Object.fromEntries(
            ['x', 'y', 'z'].map((axis) => [axis, Math.max(a[axis], b[axis]) * scale])
          ),
        };
        const support = plannedHatchSupport(
          { id: passage.id, open: false, bounds },
          map,
          geometry,
          point,
          options
        );
        if (support && (!best || support.heightFeet > best.heightFeet + 1e-6)) best = support;
      }
    }
    return best;
  }

  findLocalSupport(id, point, options = {}) {
    const map = this.getMap(id);
    const geometry = options.geometry ?? this.getMapGeometry(id);
    const ground = localMapSupport(map, geometry, point, options);
    const hatch = this._hatchSupport(map, geometry, point, options);
    return hatch && (!ground || hatch.heightFeet > ground.heightFeet + 1e-6) ? hatch : ground;
  }

  findSupportBelow(point, options = {}) {
    const maps = this.listLocationMaps(options.mapId || this.viewMapId).map(({ id }) =>
      this.getMap(id)
    );
    let best = supportBelowMaps(maps, (id) => this.getMapGeometry(id), point, options);
    for (const map of maps) {
      const local = campaignToLocalWorld(map, point);
      const x = Math.floor(local.x / map.grid.tileWorldSize);
      const z = Math.floor(local.z / map.grid.tileWorldSize);
      if (x < 0 || z < 0 || x >= map.grid.cols || z >= map.grid.rows) continue;
      const geometry =
        map.id === options.mapId && options.geometry
          ? options.geometry
          : this.getMapGeometry(map.id);
      const support = this._hatchSupport(map, geometry, local, {});
      if (!support) continue;
      const world = { ...local, y: support.heightWorld };
      const positionFeet = localWorldToCampaign(map, world);
      if (best && positionFeet.y <= best.positionFeet.y + 1e-6) continue;
      best = {
        mapId: map.id,
        world,
        positionFeet,
        surfaceId: support.id,
        layerId: support.layerId,
      };
    }
    return best;
  }

  hasLineOfSight(observer, target, options = {}) {
    if (
      options.targetMapId &&
      !this.sharesLocation(options.mapId || this.viewMapId, options.targetMapId)
    )
      return false;
    return physicalCreatureSight(observer, target, options.obstacles || this.getObstacles(options));
  }

  getOpeningConnection(mapId, openingId, { geometry = null } = {}) {
    const physical = this.connections.find((entry) => entry.id === openingId);
    if (physical) return physical;
    const passage = this.logicalPassages.find(
      (entry) =>
        entry.id === openingId &&
        entry.mapId === mapId &&
        entry.kind === 'window' &&
        entry.window?.exterior
    );
    if (!passage) return null;
    const { window } = passage;
    const normal = ['north', 'south'].includes(passage.side) ? 'z' : 'x';
    const along = normal === 'x' ? 'z' : 'x';
    const sign = ['south', 'east'].includes(passage.side) ? 1 : -1;
    const near = (a, b) => Math.abs(a - b) <= 1e-5;
    const matches = (geometry || this.getMapGeometry(mapId))
      .save()
      .volumes.filter(({ operation, bounds }) => {
        const face = sign > 0 ? bounds.min[normal] : bounds.max[normal];
        return (
          operation === 'subtract' &&
          near(bounds.min.y, window.sillFeet) &&
          near(bounds.max.y, window.sillFeet + window.heightFeet) &&
          near(bounds.min[along], window.centerFeet - window.widthFeet / 2) &&
          near(bounds.max[along], window.centerFeet + window.widthFeet / 2) &&
          near(face, window.faceFeet) &&
          near((bounds.min[normal] + bounds.max[normal]) / 2, window.centerNormalFeet)
        );
      });
    if (matches.length > 1) throw new Error('The public window has ambiguous physical openings');
    if (!matches.length) return null;
    const outside = { ...window.approachFeet, y: passage.heightFeet };
    const inside = {
      ...outside,
      [normal]: window.centerNormalFeet,
      [along]: window.centerFeet,
    };
    return {
      id: openingId,
      name: 'Window',
      kind: 'window',
      outsideMapId: mapId,
      publicWindowPreview: true,
      feature: { mapId, volumeIds: [matches[0].id] },
      ends: [
        { mapId, positionFeet: outside },
        { mapId, positionFeet: inside },
      ],
      pathFeet: [],
    };
  }

  isOpeningHoldValid(
    id,
    point,
    openingId,
    { mapId = null, geometry = null, creatureSize = 'medium' } = {}
  ) {
    const connection = this.getOpeningConnection(id, openingId, {
      geometry: id === mapId ? geometry : null,
    });
    return isOpeningHoldValid(
      [...this.maps.values()],
      connection ? [connection] : this.connections,
      { mapId: id, creatureSize, pose: { kind: 'ledge', world: point, openingId } },
      (source) => (source === mapId && geometry ? geometry : this.getMapGeometry(source))
    );
  }

  isSurfaceGripValid(
    id,
    point,
    grip,
    { mapId = null, geometry = null, creatureSize = 'medium' } = {}
  ) {
    return isSurfaceGripValid(
      [...this.maps.values()],
      { mapId: id, creatureSize, pose: { kind: 'grip', world: point, grip } },
      (source) => (source === mapId && geometry ? geometry : this.getMapGeometry(source)),
      this.connections
    );
  }

  openingSurfaceGrip(id, point, openingId, options = {}) {
    return openingSurfaceGrip(this, id, point, openingId, options);
  }
}
