// NOTE: Formatting managed by Prettier via lint:fix script.
// TerrainRebuilder.js - Debounced orchestrator to rebuild the terrain mesh.
// Applies elevation + biome-based vertex coloring.

// Simplified: expressive/atlas modes removed. Use 2D biome palette directly.
import { TERRAIN_CONFIG } from '../../config/terrain/TerrainConstants.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GRID_CONFIG } from '../../config/GameConstants.js';
import { castleSolidPrefix } from '../../config/assets/HearthfoldCastleMaps.js';
import { getBiomeColorWithHydrology } from '../../config/biome/BiomePalettes.js';
import { TerrainVolumeMeshBuilder } from './TerrainVolumeMeshBuilder.js';
import { interiorFootprint, clipPlannedInteriorFace } from './InteriorFootprint.js';
import { buildExteriorCavernWallGeometry } from './ExteriorCavernWallView.js';
import {
  clipHearthfoldCaveWallFace,
  hearthfoldCaveWallCovered,
  hearthfoldCaveWallCoverage,
  hearthfoldCaveOpeningSides,
  isHearthfoldCaveWallTile,
} from './HearthfoldCaveWalls.js';
import {
  BoundaryWallCutaway,
  castleRoomBoundaryWalls,
  dungeonBoundaryWalls,
} from './BoundaryWallCutaway.js';
import { syncWaterSurface } from './WaterSurface.js';
import {
  getTerrainLayerColor,
  getBuildingFloorAppearance,
  getTerrainMaterialStyle,
  getNaturalCavernColor,
} from './TerrainMaterialFactory.js';
import { createInteriorCutaway, clipFloorSurfaceOverlap } from './InteriorCutaway.js';
import {
  cavernRockColor,
  getCavernSurfaceColor,
} from '../../terrain/generation/CavernInteriors.js';
import { CAVERN_BIOME_KEYS, PLANNED_INTERIOR_BIOMES } from '../../config/biome/BiomeConstants.js';
import { HEARTHFOLD_CAVE_BIOMES } from '../../config/assets/HearthfoldAssets.js';
import {
  configureConstructionMaterial,
  hasConstructionMaterials,
} from './ConstructionMaterials.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { isHearthfoldBuilding } from '../../terrain/generation/HearthfoldCottage.js';
import { isHearthfoldCityWall } from '../../terrain/HearthfoldCityWalls.js';
import { hearthfoldBuildingInteriorSpec } from '../../campaigns/HearthfoldBuildingView.js';
import { alderGateModels } from '../../campaigns/HearthfoldAlderFittings.js';
import { buildConstructionDetails } from './ConstructionDetails.js';
import { updateLogicalPassageMarkers } from './LogicalPassageMarkers.js';
import {
  clipInteriorStairwellFace,
  interiorStairwellOpenings,
  updateInteriorStairPreview,
} from './InteriorStairPreview.js';
import {
  buildConstructionAssets,
  advanceConstructionAnimations,
  inheritPortcullisAnimationState,
  clipConstructionReplacementFace,
  hearthfoldChapelFloorReady,
  hearthfoldVillageDeckReady,
  publicNativeBuildingModelsReady,
  hearthfoldInnGuestWallsReady,
  hearthfoldSmithyReady,
  hearthfoldTownhouseStairReady,
  isDungeonWall,
  isHearthfoldWall,
  isVillageExterior,
  plannedDungeonWallSpec,
  plannedDungeonShapeWallSpecs,
  releaseConstructionAssets,
} from './ConstructionAssets.js';

export class TerrainRebuilder {
  // ── Constructor ───────────────────────────────────────────────────

  constructor({ gameManager, builder, debounceMs = 120 } = {}) {
    this.gameManager = gameManager;
    this.builder = builder; // instance of TerrainMeshBuilder
    this.debounceMs = debounceMs;
    this._timer = null;
    this._lastArgs = null;
    this._lastFlushTime = Number.NEGATIVE_INFINITY;
    this._constructionAssetRequest = null;
    this._constructionSpecs = null;
  }

  // ── Debounce / Request ─────────────────────────────────────────────

  refreshLogicalPassageMarkers() {
    const gm = this.gameManager;
    const mesh = gm?.threeSceneManager?.scene?.getObjectByName('TerrainMesh');
    const three = gm?.threeSceneManager?.three;
    if (mesh && three) {
      updateLogicalPassageMarkers(mesh, gm, three);
      updateInteriorStairPreview(mesh, gm, three);
    }
  }

  request(args = {}) {
    this._lastArgs = this._mergeArgs(this._lastArgs, args);
    const safeDebounce = Number.isFinite(this.debounceMs) ? this.debounceMs : 0;
    const interval = Math.max(0, safeDebounce || 0);
    const rawNow = Date.now();
    const now = Number.isFinite(rawNow) ? rawNow : 0;
    let elapsed = now - this._lastFlushTime;
    if (!Number.isFinite(elapsed) || elapsed < 0) {
      elapsed = Number.POSITIVE_INFINITY;
    }
    if (elapsed >= interval) {
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      this._flush();
      return;
    }
    const remaining = interval - elapsed;
    const delay = Number.isFinite(remaining) ? Math.max(0, remaining) : 0;
    if (!this._timer) {
      this._timer = setTimeout(() => this._flush(), delay);
      if (typeof this._timer.unref === 'function') this._timer.unref();
    }
  }

  _flush() {
    const args = this._lastArgs || {};
    this._timer = null;
    this._lastFlushTime = Date.now();
    try {
      this.rebuild(args);
    } catch (error) {
      GameErrors.gameState(error, { component: 'TerrainRebuilder', operation: 'rebuild' });
    }
  }

  _mergeArgs(existing, incoming) {
    const base = existing && typeof existing === 'object' ? { ...existing } : {};
    if (incoming && typeof incoming === 'object') {
      Object.keys(incoming).forEach((key) => {
        const value = incoming[key];
        if (value !== undefined) {
          base[key] = value;
        }
      });
    }
    return base;
  }

  // ── Rebuild Logic ─────────────────────────────────────────────────

  rebuild({ three } = {}) {
    if (!this.gameManager || !this.builder) return null;
    if (!this.gameManager.threeSceneManager || !this.gameManager.threeSceneManager.scene) {
      return null;
    }
    // Fallback to the globally imported three namespace if caller did not pass it.
    const threeNs = three || this.gameManager.threeSceneManager.three;
    const forceStandard = typeof window !== 'undefined' && window.__TT_TERRAIN_STANDARD__;
    const gm = this.gameManager;
    gm.threeSceneManager._boundaryWallCutaway?.restore();
    const cols = gm.cols;
    const rows = gm.rows;
    const getHeight = (x, y) => gm.getTerrainHeight(x, y);
    const t0 = (typeof performance !== 'undefined' && performance.now()) || Date.now();
    const neutralColor = GRID_CONFIG?.TILE_COLOR ?? 0x444444;
    const floorAppearance = getBuildingFloorAppearance(gm.campaignWorld, gm.campaignMapId);
    const cavernStyle =
      gm.terrainEngine?.cavern?.version >= 2 ||
      (gm.campaignMapId &&
        gm.campaignWorld?.getMap(gm.campaignMapId).terrain.renderStyle === 'cavern');
    const feetPerLevel = gm.spatial ? (gm.spatial.elevationUnit * 5) / gm.spatial.tileWorldSize : 1;
    const gmBiomeGetter = (gx, gy, elev) => {
      const h = Number.isFinite(elev) ? elev : 0;
      const terrainModeActive = gm.terrainEngine
        ? gm.terrainEngine.isActive
        : typeof gm.isTerrainModeActive === 'function' && gm.isTerrainModeActive();
      if (terrainModeActive) {
        const palette = TERRAIN_CONFIG.HEIGHT_COLOR_SCALE || {};
        const clamped = Math.max(
          TERRAIN_CONFIG.MIN_HEIGHT ?? -Infinity,
          Math.min(TERRAIN_CONFIG.MAX_HEIGHT ?? Infinity, Math.round(h))
        );
        let color = palette[clamped];
        if (color == null) color = palette[String(clamped)];
        if (color == null) color = palette[0];
        if (color == null) color = palette['0'];
        if (color == null) color = 0x6b7280;
        return color;
      }
      if (floorAppearance) return floorAppearance.floorColor;
      const biomeKey = gm.terrainEngine
        ? gm.terrainEngine.biomeKey
        : typeof window !== 'undefined' && window.selectedBiome;
      if (cavernStyle && CAVERN_BIOME_KEYS.includes(biomeKey))
        return getCavernSurfaceColor(gx * 5, gy * 5, h, {
          materialColor: cavernRockColor(biomeKey),
        });
      const userSelectedBiome =
        typeof window !== 'undefined' && window.__TT_USER_SELECTED_BIOME__ === true;
      if (!biomeKey || (!gm.terrainEngine && !userSelectedBiome)) {
        return neutralColor;
      }
      try {
        // Prefer hydrology-enhanced color if available
        return getBiomeColorWithHydrology(biomeKey, h);
      } catch (_) {
        const key = h.toString();
        if (Object.prototype.hasOwnProperty.call(TERRAIN_CONFIG.HEIGHT_COLOR_SCALE, key)) {
          return TERRAIN_CONFIG.HEIGHT_COLOR_SCALE[key];
        }
        return TERRAIN_CONFIG.HEIGHT_COLOR_SCALE['0'] || neutralColor;
      }
    };
    const wallColor = (x, z, height) =>
      cavernStyle &&
      !gm.terrainEngine?.isActive &&
      CAVERN_BIOME_KEYS.includes(gm.terrainEngine?.biomeKey)
        ? getCavernSurfaceColor(x * 5, z * 5, height, {
            materialColor: cavernRockColor(gm.terrainEngine.biomeKey),
          })
        : 0x050505;
    const activeMap =
      gm.campaignMapId && gm.campaignWorld ? gm.campaignWorld.getMap(gm.campaignMapId) : null;
    const geometry = gm.terrainEngine?.geometry;
    const tileWalls = [];
    const openingEntries = [];
    if (HEARTHFOLD_CAVE_BIOMES.includes(gm.terrainEngine?.biomeKey))
      for (const entries of gm.placeableMeshPool?._metadata?.values() || [])
        for (const entry of entries.values()) {
          if (isHearthfoldCaveWallTile(entry.source?.modelKey))
            tileWalls.push({ ...entry.source, persistedScale: entry.scale });
          if (/^hearthfold-cave-wall-opening-aligned(?:-cap)?$/.test(entry.source?.modelKey || ''))
            openingEntries.push(entry);
        }
    const openingSides = openingEntries.length
      ? hearthfoldCaveOpeningSides(openingEntries, geometry, gm.spatial.tileWorldSize)
      : new Set();
    const tileCoverage = tileWalls.length
      ? hearthfoldCaveWallCoverage(tileWalls, gm.spatial.tileWorldSize)
      : new Set();
    const hideCaveExterior =
      tileCoverage.size > 0 &&
      (gm.terrainEngine?.generationRecipe?.values?.assetPack === 'hearthfold' ||
        tileWalls.some(({ alignedCaveModules }) => alignedCaveModules === true)) &&
      activeMap?.grid?.plannedInterior !== true;
    const caveMapBounds = hideCaveExterior ? { widthFeet: cols * 5, depthFeet: rows * 5 } : null;
    const footprint = interiorFootprint(activeMap, geometry);
    const exteriorWalls = activeMap
      ? gm.campaignWorld?.getExteriorInteriorWalls?.(activeMap.id)
      : null;
    const buildingInterior =
      !!activeMap?.building ||
      !!activeMap?.floorContext ||
      (Number.isFinite(geometry?.terrainThicknessFeet) && activeMap?.grid.plannedInterior !== true);
    const dungeonBoundary =
      (gm.terrainEngine?.biomeKey === 'dungeon' ||
        (activeMap?.grid.plannedInterior === true &&
          PLANNED_INTERIOR_BIOMES.includes(gm.terrainEngine?.biomeKey))) &&
      (geometry?.hasVolumes || exteriorWalls?.kind === 'grid') &&
      !buildingInterior &&
      gm.threeSceneManager.camera &&
      gm.spatial
        ? dungeonBoundaryWalls({
            geometry,
            cols,
            rows,
            tileWorldSize: gm.spatial.tileWorldSize,
            plannedInterior: activeMap?.grid.plannedInterior === true,
            exteriorCavern:
              exteriorWalls ??
              (activeMap ? gm.campaignWorld?.getExteriorCavernWalls?.(activeMap.id) : null),
            ...(cavernStyle && footprint
              ? { cavernRelief: { getHeight, elevationUnit: gm.spatial.elevationUnit } }
              : {}),
          })
        : null;
    const boundary =
      activeMap?.castleRoom && geometry?.hasVolumes && gm.spatial && gm.threeSceneManager.camera
        ? castleRoomBoundaryWalls({ geometry, cols, rows, tileWorldSize: gm.spatial.tileWorldSize })
        : dungeonBoundary;
    const boundaryCutaway =
      (boundary ||
        (cavernStyle &&
          CAVERN_BIOME_KEYS.includes(gm.terrainEngine?.biomeKey) &&
          !buildingInterior)) &&
      gm.threeSceneManager.camera &&
      gm.spatial
        ? new BoundaryWallCutaway({
            cols,
            rows,
            getHeight,
            tileWorldSize: gm.spatial.tileWorldSize,
            elevationUnit: gm.spatial.elevationUnit,
            three: threeNs,
            boundary,
          })
        : null;
    const getBoundaryWallCell = boundaryCutaway
      ? (x, z, span) => boundaryCutaway.boundaryCell(x, z, span)
      : null;
    const wantsWalls = !!(threeNs && threeNs.BufferGeometry);
    // Padded neighboring map grids must not truncate an independently viewed tall room.
    const cutaway =
      !activeMap?.castleRoom && geometry?.hasVolumes ? createInteriorCutaway(gm) : null;
    const visibleLayers = activeMap?.castleRoom
      ? (gm.terrainEngine.visibleLayers ?? ['ground', 'stairs', 'castle', 'balcony']).filter(
          (layer) => layer !== 'roof'
        )
      : (gm.terrainEngine?.visibleLayers ?? null);
    const scene = gm.threeSceneManager.scene;
    const specs = [
      ...this._readConstructionSpecs(geometry, activeMap),
      ...(exteriorWalls?.specs || []),
    ];
    const nativeInterior = activeMap?.building
      ? hearthfoldBuildingInteriorSpec(gm.campaignWorld, activeMap)
      : null;
    if (nativeInterior) specs.push(nativeInterior);
    for (const spec of specs)
      if (spec.id.includes(':shape:detail:') || spec.id.startsWith('exterior:wall:'))
        dungeonBoundary?.structureIds.add(spec.id);
    const portcullises =
      activeMap?.terrain.portcullises ?? alderGateModels(gm.campaignWorld, activeMap?.id);
    const assets = this._prepareConstructionAssets({
      scene,
      specs,
      portcullises,
      three: threeNs,
      worldUnitsPerFoot:
        specs.length || portcullises.length || activeMap?.terrain.roofCutaways?.length
          ? gm.spatial.tileWorldSize / 5
          : null,
      visibleLayers: gm.terrainEngine?.visibleLayers ?? null,
      modelAssetCache: gm.modelAssetCache,
    });
    const visualReplacements = assets?.userData.replacements ?? [];
    const nativeStairReady = hearthfoldTownhouseStairReady(activeMap, assets, gm.placeableMeshPool);
    const nativeSmithyReady = hearthfoldSmithyReady(activeMap, assets, gm.placeableMeshPool);
    const nativeInnWallsReady = hearthfoldInnGuestWallsReady(
      activeMap,
      assets,
      gm.placeableMeshPool
    );
    const nativeChapelFloorReady = hearthfoldChapelFloorReady(
      activeMap,
      assets,
      gm.placeableMeshPool
    );
    const stairOpenings = interiorStairwellOpenings(gm);
    const nativeVillageReady = hearthfoldVillageDeckReady(activeMap, assets, gm.placeableMeshPool);
    const publicNativeVolumes =
      activeMap?.terrain.nativeBuildingVolumeIds?.length &&
      publicNativeBuildingModelsReady(activeMap, gm.placeableMeshPool)
        ? new Set(activeMap?.terrain.nativeBuildingVolumeIds ?? [])
        : new Set();
    const nativePrefix = activeMap && castleSolidPrefix(activeMap.id);
    const exteriorSolids = activeMap?.terrain.geometry?.volumes.some(({ id }) =>
      id.startsWith(nativePrefix)
    );
    const caveClimbVertices = [];
    const nativeStairVertices = [];
    const smithyFixtureVertices = [];
    const innGuestWallVertices = [];
    const chapelFloorVertices = [];
    const villagePickingVertices = [];
    const preservePicking = (points, output) => {
      const vertices = points.map((point) =>
        Array.isArray(point) ? point : [point.x, point.y, point.z]
      );
      for (let index = 1; index < vertices.length - 1; index++)
        for (const point of [vertices[0], vertices[index], vertices[index + 1]])
          output.push(...point.map((coordinate) => (coordinate * gm.spatial.tileWorldSize) / 5));
    };
    const clipFace =
      visualReplacements.length ||
      nativeStairReady ||
      nativeSmithyReady ||
      nativeInnWallsReady ||
      nativeChapelFloorReady ||
      nativeVillageReady ||
      publicNativeVolumes.size ||
      exteriorSolids ||
      stairOpenings.length ||
      footprint ||
      tileCoverage.size
        ? (source, points) => {
            if (exteriorSolids && source?.id?.startsWith(nativePrefix)) {
              preservePicking(points, villagePickingVertices);
              return [];
            }
            if (publicNativeVolumes.has(source?.id)) {
              preservePicking(points, villagePickingVertices);
              return [];
            }
            if (nativeVillageReady && source?.id?.startsWith(`${activeMap.id}:auto:village:`)) {
              preservePicking(points, villagePickingVertices);
              return [];
            }
            if (
              nativeChapelFloorReady &&
              source?.id === 'terrain' &&
              points.every((point) => Math.abs(Array.isArray(point) ? point[1] : point.y) < 1e-6)
            ) {
              preservePicking(points, chapelFloorVertices);
              return [];
            }
            if (nativeStairReady && source?.id?.startsWith(`${activeMap.id}:auto:step-`)) {
              preservePicking(points, nativeStairVertices);
              return [];
            }
            if (
              nativeSmithyReady &&
              source?.id?.startsWith(`${activeMap.id}:auto:smithy-fixture-`)
            ) {
              preservePicking(points, smithyFixtureVertices);
              return [];
            }
            if (
              nativeInnWallsReady &&
              (source?.id?.startsWith(`${activeMap.id}:auto:inn-guest-wall-`) ||
                source?.id?.startsWith(`${activeMap.id}:auto:inn-guest-opening-`))
            ) {
              preservePicking(points, innGuestWallVertices);
              return [];
            }
            const polygons = visualReplacements.length
              ? clipConstructionReplacementFace({
                  source,
                  points,
                  replacements: visualReplacements,
                })
              : [points];
            if (
              polygons.length === 0 &&
              visualReplacements.some(
                (entry) =>
                  entry.volumeIds?.includes(source?.id) ||
                  (entry.structureId === source?.structureId &&
                    getHearthfoldVillageSupport(entry.spec))
              )
            )
              preservePicking(points, villagePickingVertices);
            return polygons
              .flatMap((polygon) => clipInteriorStairwellFace(source, polygon, stairOpenings))
              .flatMap((polygon) => clipPlannedInteriorFace(activeMap, footprint, source, polygon))
              .flatMap((polygon) => {
                // Cladding replaces the visible face, but the physical wall must remain pickable.
                if (
                  !gm.publicPlayerPresentation &&
                  tileCoverage.size &&
                  source?.id === 'generated-hearthfold-cave-terrace-platform' &&
                  source.source === 'generated'
                ) {
                  const points = polygon.map((point) =>
                    Array.isArray(point) ? point : [point.x, point.y, point.z]
                  );
                  const heights = points.map((point) => point[1]);
                  if (Math.max(...heights) - Math.min(...heights) > 1e-6) {
                    for (let index = 1; index < points.length - 1; index++)
                      for (const point of [points[0], points[index], points[index + 1]])
                        caveClimbVertices.push(
                          ...point.map((coordinate) => (coordinate * gm.spatial.tileWorldSize) / 5)
                        );
                  }
                }
                return clipHearthfoldCaveWallFace(
                  tileCoverage,
                  source,
                  polygon,
                  caveMapBounds,
                  openingSides
                );
              });
          }
        : null;
    let geo = gm.terrainEngine?.geometry.hasVolumes
      ? new TerrainVolumeMeshBuilder().build({
          movementTerrain: geometry.movementTerrain,
          geometry: cutaway
            ? cutaway.query(
                gm.terrainEngine.geometry,
                cutaway.map,
                gm.terrainEngine.geometry.getPartition(),
                { includeFloor: true }
              )
            : gm.terrainEngine.geometry,
          three: threeNs,
          worldUnitsPerFoot: gm.spatial.tileWorldSize / 5,
          visibleLayers,
          clipFace,
          getBoundaryWallCell,
          getDungeonLintelBounds: dungeonBoundary?.lintelBoundsFor ?? null,
          preserveHeightfieldWallColor:
            cavernStyle &&
            !gm.terrainEngine?.isActive &&
            CAVERN_BIOME_KEYS.includes(gm.terrainEngine?.biomeKey),
          getStyle: (_x, _z, _y, span) =>
            getTerrainMaterialStyle(span, floorAppearance, gm.terrainEngine.biomeKey),
          getColor: (x, z, height, span) => {
            const natural = getNaturalCavernColor(
              x,
              z,
              height,
              span,
              gm.terrainEngine.biomeKey,
              cavernStyle,
              feetPerLevel
            );
            if (natural !== null) return natural;
            if (span.materialColor !== undefined)
              return getTerrainLayerColor(
                span.layerId,
                gm.terrainEngine.biomeKey,
                span.materialRole,
                span.materialColor
              );
            if (floorAppearance) return floorAppearance.floorColor;
            if (span.id === 'terrain') {
              return gmBiomeGetter(
                Math.floor(x / 5),
                Math.floor(z / 5),
                feetPerLevel > 0 ? height / feetPerLevel : 0
              );
            }
            return getTerrainLayerColor(
              span.layerId,
              gm.terrainEngine.biomeKey,
              span.materialRole,
              span.materialColor
            );
          },
        })
      : this.builder.build({
          movementTerrain: geometry?.movementTerrain,
          cols,
          rows,
          getHeight,
          three: threeNs,
          getBiomeColor: gmBiomeGetter,
          getWallColor: wantsWalls ? wallColor : undefined,
          getBoundaryWallCell,
          ...(tileCoverage.size
            ? {
                getWallVisible: (x, z, side) =>
                  !hearthfoldCaveWallCovered(tileCoverage, x, z, side) &&
                  !(
                    hideCaveExterior &&
                    ((side === 'west' && x === 0) ||
                      (side === 'east' && x === cols - 1) ||
                      (side === 'north' && z === 0) ||
                      (side === 'south' && z === rows - 1))
                  ),
              }
            : {}),
          ...(activeMap?.grid.interiorMask
            ? { getCellVisible: (x, z) => activeMap.grid.interiorMask[z][x] }
            : {}),
          renderHiddenCellWalls: activeMap?.grid.exteriorWalls !== true,
        });
    if (
      (floorAppearance || gm.terrainEngine?.biomeKey === 'dungeon') &&
      !geo.getAttribute('constructionMaterial')
    )
      geo.setAttribute(
        'constructionMaterial',
        new threeNs.Float32BufferAttribute(
          new Float32Array(geo.getAttribute('position').count).fill(
            getTerrainMaterialStyle({ id: 'terrain' }, floorAppearance, gm.terrainEngine.biomeKey)
          ),
          1
        )
      );
    if (gm.campaignWorld && !Number.isFinite(gm.terrainEngine.geometry.terrainThicknessFeet)) {
      const clipped = clipFloorSurfaceOverlap(geo, {
        world: gm.campaignWorld,
        map: gm.campaignWorld.getMap(gm.campaignMapId),
        three: threeNs,
      });
      if (clipped !== geo) geo.dispose();
      geo = clipped;
    }
    if (activeMap) {
      const exterior = buildExteriorCavernWallGeometry({
        world: gm.campaignWorld,
        map: activeMap,
        three: threeNs,
        getBoundaryWallCell,
        includeLintelAttribute: !!dungeonBoundary,
        visibleLayers: gm.terrainEngine.visibleLayers,
        ...(tileCoverage.size
          ? {
              clipWallFace: (source, points) =>
                clipHearthfoldCaveWallFace(tileCoverage, source, points),
            }
          : {}),
      });
      if (exterior) {
        const main = geo.index ? geo.toNonIndexed() : geo;
        const walls = exterior.index ? exterior.toNonIndexed() : exterior;
        if (main !== geo) geo.dispose();
        if (walls !== exterior) exterior.dispose();
        for (const name of ['constructionMaterial', 'boundaryWallCell', 'dungeonLintel']) {
          if (main.getAttribute(name) && !walls.getAttribute(name))
            walls.setAttribute(
              name,
              new threeNs.Float32BufferAttribute(
                new Float32Array(walls.getAttribute('position').count),
                1
              )
            );
          if (walls.getAttribute(name) && !main.getAttribute(name))
            main.setAttribute(
              name,
              new threeNs.Float32BufferAttribute(
                new Float32Array(main.getAttribute('position').count),
                1
              )
            );
        }
        const merged = mergeGeometries([main, walls]);
        walls.dispose();
        if (!merged) {
          main.dispose();
          throw new Error('The cavern exterior walls could not be combined with the room');
        }
        main.dispose();
        geo = merged;
      }
    }
    // Debug sample of first vertex color to help diagnose "all black" issues.
    try {
      if (typeof window !== 'undefined' && !window.__TT_LAST_TERRAIN_COLOR_SAMPLE__) {
        const colAttr = geo.getAttribute('color');
        if (colAttr && colAttr.count > 0) {
          const r = Math.round(colAttr.array[0] * 255);
          const g2 = Math.round(colAttr.array[1] * 255);
          const b = Math.round(colAttr.array[2] * 255);
          const sampleHex = (r << 16) | (g2 << 8) | b;
          window.__TT_LAST_TERRAIN_COLOR_SAMPLE__ = sampleHex;
          // eslint-disable-next-line no-console
          console.info('[TerrainRebuilder] Sample vertex color hex:', sampleHex.toString(16));
        }
      }
    } catch (_) {
      /* ignore debug sampling */
    }
    let mesh = scene.getObjectByName('TerrainMesh');
    if (!mesh) {
      let material;
      // Prefer Lambert (simpler diffuse) unless explicitly overridden to Standard via flag.
      const forceStandard = typeof window !== 'undefined' && window.__TT_TERRAIN_STANDARD__;
      try {
        if (!forceStandard && threeNs?.MeshLambertMaterial) {
          material = new threeNs.MeshLambertMaterial({ vertexColors: true });
        } else if (threeNs?.MeshStandardMaterial) {
          material = new threeNs.MeshStandardMaterial({
            vertexColors: true,
            flatShading: false,
            roughness: 0.92,
            metalness: 0.0,
          });
        }
      } catch (_) {
        /* fallback below */
      }
      if (!material) {
        const FallbackMaterial = threeNs?.MeshBasicMaterial || function Dummy() {};
        material = new FallbackMaterial({ vertexColors: true });
      }
      try {
        if (geo.getAttribute('color') && material && material.isMaterial) {
          material.vertexColors = true;
        }
        if (material && material.isMaterial && threeNs?.DoubleSide) {
          material.side = threeNs.DoubleSide;
        }
      } catch (_) {
        /* ignore */
      }
      mesh = new threeNs.Mesh(geo, material);
      mesh.name = 'TerrainMesh';
      mesh.position.set(0, 0, 0);
      // Enable ground to receive shadows from directional light (flora, tokens)
      try {
        mesh.receiveShadow = true;
      } catch (_) {
        /* ignore shadow flag set failure */
      }
      scene.add(mesh);
    } else {
      mesh.geometry.dispose();
      mesh.geometry = geo;
      try {
        // If current material is Basic, upgrade to Standard once for lighting.
        if (
          threeNs?.MeshLambertMaterial &&
          !forceStandard &&
          (!mesh.material ||
            mesh.material.isMeshBasicMaterial ||
            mesh.material.isMeshStandardMaterial)
        ) {
          try {
            mesh.material.dispose?.();
          } catch (_) {
            /* ignore */
          }
          try {
            mesh.material = new threeNs.MeshLambertMaterial({ vertexColors: true });
          } catch (_) {
            /* ignore */
          }
        } else if (
          forceStandard &&
          threeNs?.MeshStandardMaterial &&
          (!mesh.material ||
            mesh.material.isMeshBasicMaterial ||
            mesh.material.isMeshLambertMaterial)
        ) {
          try {
            mesh.material.dispose?.();
          } catch (_) {
            /* ignore */
          }
          try {
            mesh.material = new threeNs.MeshStandardMaterial({
              vertexColors: true,
              flatShading: false,
              roughness: 0.92,
              metalness: 0.0,
            });
          } catch (_) {
            mesh.material = new threeNs.MeshBasicMaterial({ vertexColors: true });
          }
        }
      } catch (_) {
        /* ignore material swap */
      }
      try {
        if (geo.getAttribute('color') && mesh.material) {
          mesh.material.vertexColors = true;
          if (threeNs?.DoubleSide) mesh.material.side = threeNs.DoubleSide;
          mesh.material.needsUpdate = true;
        }
      } catch (_) {
        /* ignore */
      }
      try {
        if (mesh.position && (mesh.position.x !== 0 || mesh.position.z !== 0)) {
          mesh.position.set(0, 0, 0);
        }
      } catch (_) {
        /* ignore reposition */
      }
    }
    if (hasConstructionMaterials(geo))
      configureConstructionMaterial(mesh.material, gm.spatial.tileWorldSize / 5);
    for (const [name, vertices] of [
      ['HearthfoldCaveClimbSurfaces', caveClimbVertices],
      ['HearthfoldTownhouseStairSurfaces', nativeStairVertices],
      ['HearthfoldSmithyFixtureSurfaces', smithyFixtureVertices],
      ['HearthfoldInnGuestWallSurfaces', innGuestWallVertices],
      ['HearthfoldChapelFloorSurfaces', chapelFloorVertices],
      ['HearthfoldNativeBuildingSurfaces', villagePickingVertices],
    ]) {
      const previous = mesh.getObjectByName?.(name);
      if (previous) {
        previous.geometry.dispose();
        previous.material.dispose();
        previous.removeFromParent();
      }
      if (!vertices.length) continue;
      const surfaceGeometry = new threeNs.BufferGeometry();
      surfaceGeometry.setAttribute('position', new threeNs.Float32BufferAttribute(vertices, 3));
      surfaceGeometry.computeVertexNormals();
      const material = new threeNs.MeshBasicMaterial({ side: threeNs.DoubleSide });
      const surfaces = new threeNs.Mesh(surfaceGeometry, material);
      surfaces.name = name;
      surfaces.visible = false;
      mesh.add(surfaces);
    }
    mesh.castShadow = !!gm.terrainEngine?.geometry.hasVolumes;
    const detailsInput =
      typeof geometry?.constructionDetailsSignature === 'string'
        ? geometry.constructionDetailsSignature
        : specs;
    const detailsSignature = JSON.stringify([
      detailsInput,
      gm.spatial?.tileWorldSize,
      gm.terrainEngine?.visibleLayers,
      visualReplacements.map((entry) => entry.structureId),
    ]);
    if (detailsSignature !== mesh.userData?.constructionDetailsSignature) {
      mesh.userData ??= {};
      const old = mesh.getObjectByName?.('ConstructionDetails');
      if (old) {
        old.geometry.dispose();
        old.removeFromParent();
      }
      if (specs.length) {
        const detailsGeometry = buildConstructionDetails({
          specs,
          three: threeNs,
          worldUnitsPerFoot: gm.spatial.tileWorldSize / 5,
          visibleLayers: gm.terrainEngine.visibleLayers,
          cladStructureIds: new Set(visualReplacements.map((entry) => entry.structureId)),
        });
        if (detailsGeometry) {
          const details = new threeNs.Mesh(detailsGeometry, mesh.material);
          details.name = 'ConstructionDetails';
          details.raycast = () => {};
          details.userData.renderOnly = true;
          details.castShadow = true;
          details.receiveShadow = true;
          mesh.add(details);
        }
      }
      mesh.userData.constructionDetailsSignature = detailsSignature;
    }
    const details = mesh.getObjectByName?.('ConstructionDetails');
    if (details) details.material = mesh.material;
    const previousAssets = mesh.getObjectByName?.('ConstructionAssets');
    if (previousAssets !== assets) {
      inheritPortcullisAnimationState(previousAssets, assets);
      releaseConstructionAssets(previousAssets);
      if (assets) {
        mesh.add(assets);
        if (
          assets._constructionMotion?.length ||
          assets._roofCutaways?.length ||
          assets._portcullisAssets?.length
        ) {
          advanceConstructionAnimations(assets, performance.now(), gm);
          assets._stopConstructionAnimation = gm.threeSceneManager.addAnimationCallback(
            (timestamp) => advanceConstructionAnimations(assets, timestamp, gm)
          );
        }
      }
      if (
        (nativeInterior ||
          assets?.userData.replacements.some(
            (entry) => entry.fullExterior && getHearthfoldVillageSupport(entry.spec)?.deckMetres
          )) &&
        gm.token3DAdapter?.syncMapProjections
      )
        gm.token3DAdapter.syncMapProjections().catch((error) =>
          GameErrors.gameState(error, {
            component: 'TerrainRebuilder',
            operation: 'refresh-native-building-projections',
          })
        );
    }
    const layers = gm.terrainEngine?.visibleLayers;
    syncWaterSurface(mesh, {
      movementMedia: gm.terrainEngine?.movementMedia,
      showDiggable: gm.terrainEngine?.isActive === true && !gm.publicPlayerPresentation,
      biomeKey:
        !buildingInterior && (!layers || layers.includes('ground'))
          ? gm.terrainEngine?.biomeKey
          : null,
      cols,
      rows,
      getHeight,
      tileWorldSize: gm.spatial?.tileWorldSize,
      three: threeNs,
    });
    boundaryCutaway?.attach(mesh);
    boundaryCutaway?.attachWallModels(assets, dungeonBoundary?.structureIds);
    boundaryCutaway?.attachSceneryWallModels(gm.placeableMeshPool);
    gm.threeSceneManager._boundaryWallCutaway = boundaryCutaway;
    boundaryCutaway?.update(gm.threeSceneManager.camera);
    updateLogicalPassageMarkers(mesh, gm, threeNs);
    updateInteriorStairPreview(mesh, gm, threeNs);
    try {
      const currentOpacity = Number.isFinite(gm?.threeSceneManager?._terrainMeshOpacity)
        ? gm.threeSceneManager._terrainMeshOpacity
        : 1;
      gm?.threeSceneManager?.setTerrainMeshOpacity?.(currentOpacity);
    } catch (_) {
      /* ignore opacity sync */
    }
    try {
      gm?.threeSceneManager?.syncGridOverlayToTerrain?.();
    } catch (_) {
      /* ignore grid overlay sync */
    }
    try {
      const t1 = (typeof performance !== 'undefined' && performance.now()) || Date.now();
      const dt = t1 - t0;
      if (typeof window !== 'undefined') {
        window.__TT_METRICS__ = window.__TT_METRICS__ || {};
        window.__TT_METRICS__.terrain = window.__TT_METRICS__.terrain || {};
        window.__TT_METRICS__.terrain.lastRebuildMs = dt;
        window.__TT_METRICS__.terrain.lastRebuildCols = cols;
        window.__TT_METRICS__.terrain.lastRebuildRows = rows;
        window.__TT_METRICS__.terrain.rebuildCount =
          (window.__TT_METRICS__.terrain.rebuildCount || 0) + 1;
      }
    } catch (_) {
      /* ignore metrics errors */
    }
    try {
      gm?.threeSceneManager?.registerTerrainGeometryBasis?.(mesh?.geometry);
    } catch (_) {
      /* ignore terrain basis registration */
    }
    return mesh;
  }

  _readConstructionSpecs(geometry, map = null) {
    if (!geometry) return [];
    const details = geometry.constructionDetailsSignature;
    const signature =
      typeof details === 'string' && Number.isSafeInteger(geometry.revision)
        ? `${geometry.revision}:${details}:${map?.grid?.plannedInterior}:${map?.terrain?.biome}:${map?.terrain?.seed}`
        : null;
    if (
      typeof signature === 'string' &&
      this._constructionSpecs?.geometry === geometry &&
      this._constructionSpecs.signature === signature
    )
      return this._constructionSpecs.specs;
    const specs = geometry
      .getStructures()
      .filter((spec) => spec.appearance)
      .map((spec) => plannedDungeonWallSpec(spec, geometry));
    specs.push(...plannedDungeonShapeWallSpecs(map, geometry));
    if (typeof signature === 'string') this._constructionSpecs = { geometry, signature, specs };
    return specs;
  }

  _prepareConstructionAssets({
    scene,
    specs,
    portcullises = [],
    three,
    worldUnitsPerFoot,
    visibleLayers,
    modelAssetCache,
  }) {
    const gm = this.gameManager;
    const roofCutaways = (
      gm.campaignWorld?.getMapSnapshot?.(gm.campaignMapId)?.terrain.roofCutaways || []
    ).map((roof) => ({
      ...roof,
      roofVolume: gm.terrainEngine.geometry.getVolume(roof.roofVolumeId),
      floorVolume: gm.terrainEngine.geometry.getVolume(roof.floorVolumeId),
    }));
    const candidates = specs.filter(
      (spec) =>
        isVillageExterior(spec) ||
        isDungeonWall(spec) ||
        isHearthfoldWall(spec) ||
        isHearthfoldCityWall(spec) ||
        isHearthfoldBuilding(spec)
    );
    if (
      !modelAssetCache?.getModel ||
      (!candidates.length && !portcullises.length && !roofCutaways.length)
    ) {
      this._constructionAssetRequest = null;
      return null;
    }
    const signature = JSON.stringify([
      candidates,
      portcullises,
      roofCutaways,
      worldUnitsPerFoot,
      visibleLayers,
    ]);
    const previous = this._constructionAssetRequest;
    if (previous?.signature === signature && previous.scene === scene) return previous.assets;

    const request = { signature, scene, assets: null };
    this._constructionAssetRequest = request;
    buildConstructionAssets({
      specs: candidates,
      portcullises,
      roofCutaways,
      three,
      worldUnitsPerFoot,
      visibleLayers,
      modelAssetCache,
    })
      .then((assets) => {
        if (
          this._constructionAssetRequest !== request ||
          this.gameManager.threeSceneManager.scene !== scene
        ) {
          releaseConstructionAssets(assets);
          return;
        }
        if (!assets.children.length) return;
        // Hide the replaced faces only on the rebuild that can also attach the finished kit.
        request.assets = assets;
        this.request({ three });
      })
      .catch((error) => {
        GameErrors.gameState(error, {
          component: 'TerrainRebuilder',
          operation: 'construction-assets',
        });
      });
    return null;
  }
}
import { getHearthfoldVillageSupport } from '../../config/assets/HearthfoldVillageAssets.js';
