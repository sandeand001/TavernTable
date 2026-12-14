import { logger, LOG_LEVEL, LOG_CATEGORY } from '../utils/logger/Logger.js';
import { TERRAIN_CONFIG } from '../config/terrain/TerrainConstants.js';
import { DUNGEON_ROOM_COUNT, RETIRED_BIOME_KEYS } from '../config/biome/BiomeConstants.js';
import { TerrainDataStore } from './TerrainDataStore.js';
import { TerrainBrushController } from './brush/TerrainBrushController.js';
import { computeBrushFootprint, normalizeBrushSize } from './brush/BrushCommon.js';
import {
  generateBiomeElevationField,
  getBiomeElevationScaleHint,
  isAllDefaultHeight,
} from './generation/BiomeElevationGenerator.js';
import { TerrainHeightUtils } from '../utils/terrain/TerrainHeightUtils.js';
import { TerrainGeometry } from './TerrainGeometry.js';
import { normalizeMovementMedia } from './MovementMedia.js';
import {
  rebuildHearthfoldCityWalls,
  isHearthfoldCityWall,
  snapHearthfoldCityWall,
} from './HearthfoldCityWalls.js';
import {
  createStructure,
  structureVolumes,
  replaceStructureGeometry,
  STRUCTURE_TYPES,
} from './ConstructionBlueprints.js';
import { generateBiomeStructures } from './generation/BiomeStructures.js';
import { planBiomePopulation } from './flora/BiomePopulation.js';
import { buildingForHeight } from './BuildingModel.js';
import {
  createBuildingSnapPreview,
  withBuildingSnapContext,
  freezeConstructionPreview,
} from './BuildingSnaps.js';
import { normalizeCavernRecipe } from './generation/CavernInteriors.js';
import { isAssetAllowedInBiome } from '../config/assets/BiomeAssetMatrix.js';
import { supportsBiomeSceneryPack } from '../config/assets/BiomeSceneryAssets.js';
import { sameJsonValue } from '../utils/JsonValue.js';

function validateDimensions(cols, rows) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
    throw new RangeError('Terrain dimensions must be positive integers');
  }
}

function validateHeights(heights) {
  if (!Array.isArray(heights) || !heights.length || !Array.isArray(heights[0])) {
    throw new TypeError('Terrain heights must be a non-empty rectangular array');
  }
  const rows = heights.length;
  const cols = heights[0].length;
  validateDimensions(cols, rows);
  if (
    heights.some(
      (row) =>
        !Array.isArray(row) ||
        row.length !== cols ||
        row.some(
          (height) =>
            !Number.isFinite(height) ||
            height < TERRAIN_CONFIG.MIN_HEIGHT ||
            height > TERRAIN_CONFIG.MAX_HEIGHT
        )
    )
  ) {
    throw new RangeError('Terrain heights must be rectangular and within the supported range');
  }
  return { cols, rows };
}

function validateSeed(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError('The biome seed must be an unsigned 32-bit integer');
  }
}

function validateBiome(biomeKey) {
  if (biomeKey !== null && (typeof biomeKey !== 'string' || !biomeKey.trim())) {
    throw new TypeError('The biome must be a non-empty key or null');
  }
  if (RETIRED_BIOME_KEYS.includes(biomeKey))
    throw new RangeError('This biome is no longer supported');
}

function validateScale(scale) {
  if (!Number.isFinite(scale) || scale < 0) {
    throw new RangeError('Elevation scale must be a finite non-negative number');
  }
}

function validateDensity(density) {
  if (!Number.isFinite(density) || density < 0) {
    throw new RangeError('Tree density must be a finite non-negative number');
  }
}

const GENERATION_RECIPE_FIELDS = [
  'relief',
  'roughness',
  'waterBias',
  'densityMultiplier',
  'canvasScale',
  'layoutFamily',
  'outerWards',
  'cavernExitCount',
  'dungeonRoomCount',
  'assetPack',
];

function normalizeGenerationRecipe(biomeKey, options) {
  const values = {};
  for (const field of GENERATION_RECIPE_FIELDS)
    if (options[field] !== undefined) values[field] = options[field];
  return { version: 1, biomeKey, values };
}

function validateGenerationRecipe(recipe) {
  if (
    !recipe ||
    typeof recipe !== 'object' ||
    Array.isArray(recipe) ||
    recipe.version !== 1 ||
    typeof recipe.biomeKey !== 'string' ||
    recipe.biomeKey.length > 150 ||
    !recipe.values ||
    typeof recipe.values !== 'object' ||
    Array.isArray(recipe.values) ||
    Object.keys(recipe.values).some((key) => !GENERATION_RECIPE_FIELDS.includes(key))
  )
    throw new TypeError('Saved generation recipe is invalid');
  const { values } = recipe;
  if (
    (values.relief !== undefined &&
      (!Number.isFinite(values.relief) || values.relief < 0.1 || values.relief > 5)) ||
    (values.roughness !== undefined &&
      (!Number.isFinite(values.roughness) || values.roughness < 0.1 || values.roughness > 5)) ||
    (values.waterBias !== undefined &&
      (!Number.isFinite(values.waterBias) || Math.abs(values.waterBias) > 5)) ||
    (values.densityMultiplier !== undefined &&
      (!Number.isFinite(values.densityMultiplier) ||
        values.densityMultiplier < 0 ||
        values.densityMultiplier > 100)) ||
    (values.canvasScale !== undefined &&
      (!Number.isFinite(values.canvasScale) ||
        values.canvasScale < 0.5 ||
        values.canvasScale > 2)) ||
    (values.layoutFamily !== undefined &&
      !['citadel', 'bailey', 'palace'].includes(values.layoutFamily)) ||
    (values.outerWards !== undefined && typeof values.outerWards !== 'boolean') ||
    (values.cavernExitCount !== undefined &&
      (!Number.isInteger(values.cavernExitCount) ||
        values.cavernExitCount < 1 ||
        values.cavernExitCount > 4)) ||
    (values.dungeonRoomCount !== undefined &&
      (!Number.isInteger(values.dungeonRoomCount) ||
        values.dungeonRoomCount < DUNGEON_ROOM_COUNT.min ||
        values.dungeonRoomCount > DUNGEON_ROOM_COUNT.max)) ||
    (values.assetPack !== undefined && !supportsBiomeSceneryPack(values.assetPack, recipe.biomeKey))
  )
    throw new TypeError('Saved generation recipe values are invalid');
  validateBiome(recipe.biomeKey);
  return JSON.parse(JSON.stringify(recipe));
}

export class TerrainEngine {
  constructor(cols, rows, baseHeights = null) {
    validateDimensions(cols, rows);
    if (baseHeights !== null) {
      const dimensions = validateHeights(baseHeights);
      if (dimensions.cols !== cols || dimensions.rows !== rows) {
        throw new Error('Initial terrain heights do not match the grid dimensions');
      }
    }
    this._dataStore = new TerrainDataStore(cols, rows);
    if (baseHeights !== null) this._dataStore.restoreHeights(baseHeights);
    this._brush = new TerrainBrushController(this._dataStore);
    this._isActive = false;
    this._stroke = null;
    this._constructionTool = null;
    this._hover = null;
    this._undo = [];
    this._redo = [];
    this._isGenerating = false;
    this._biomeKey = null;
    this._generationRecipe = null;
    this._cavern = null;
    this._structureGenerationEnabled = true;
    const settings = typeof window !== 'undefined' ? window.richShadingSettings : null;
    this._biomeSeed = Number.isInteger(settings?.seed)
      ? settings.seed >>> 0
      : Math.floor(Math.random() * 0x100000000) >>> 0;
    this._elevationScale = TERRAIN_CONFIG.ELEVATION_SHADOW_OFFSET;
    this._richShadingEnabled = !!settings?.enabled;
    const density = typeof window !== 'undefined' ? window.treeDensityMultiplier : null;
    this._treeDensityMultiplier = Number.isFinite(density) && density >= 0 ? density : 1;
    this._selectedPlaceable = null;
    this._placeablesPanelVisible = false;
    this._placeableRemovalMode = false;
    this._ptBrushSize = this._brush.brushSize;
    this._feetPerLevel = 2.5;
    this._geometry = this._createGeometry(cols, rows);
    this._visibleLayers = null;
    this._geometryValidators = new Set();
    this._geometryParticipant = null;
    this._geometryReceipts = new WeakMap();
    this._structureSnapPreviews = new WeakMap();
    this._listeners = Object.fromEntries(
      [
        'heightChanged',
        'brushMoved',
        'brushCommitted',
        'activationChanged',
        'placeableChanged',
        'biomeChanged',
        'biomeGenerated',
        'resized',
        'scaleChanged',
        'changed',
        'editorChanged',
      ].map((event) => [event, new Set()])
    );
  }

  activate() {
    if (this._isActive) return;
    this._isActive = true;
    this._emit('activationChanged', { active: true });
    this.refreshAppearance();
  }

  deactivate() {
    this.cancelBrushStroke();
    this.setConstructionTool(null);
    if (!this._isActive) return;
    this._isActive = false;
    this._emit('activationChanged', { active: false });
    this.refreshAppearance();
  }

  resize(cols, rows) {
    validateDimensions(cols, rows);
    normalizeMovementMedia(this.movementMedia, { widthFeet: cols * 5, depthFeet: rows * 5 });
    this.cancelBrushStroke();
    if (cols === this.cols && rows === this.rows) return false;
    const geometry = this._createGeometry(cols, rows);
    const snapshot = this.geometry.save();
    const volumes = snapshot.volumes
      .map((volume) => ({
        ...volume,
        bounds: {
          min: { ...volume.bounds.min },
          max: {
            ...volume.bounds.max,
            x: Math.min(cols * 5, volume.bounds.max.x),
            z: Math.min(rows * 5, volume.bounds.max.z),
          },
        },
      }))
      .filter(({ bounds }) => bounds.min.x < bounds.max.x && bounds.min.z < bounds.max.z);
    const remaining = new Set(
      volumes
        .filter((volume) => volume.operation === 'add')
        .map((volume) => volume.structureId)
        .filter(Boolean)
    );
    const structures = this.geometry.getStructures().filter((spec) => remaining.has(spec.id));
    geometry.load({
      version: Math.max(3, snapshot.version),
      volumes: volumes.filter((volume) => !volume.structureId || remaining.has(volume.structureId)),
      structures,
    });
    geometry.setDifficultTerrain(
      this.geometry.difficultTerrain.filter(({ gridX, gridY }) => gridX < cols && gridY < rows)
    );
    this._dataStore.resize(cols, rows);
    this._geometry = geometry;
    this._visibleLayers = null;
    this._clearHistory();
    this._emit('resized', { cols, rows });
    this._changed('resize');
    return true;
  }

  reset() {
    this.cancelBrushStroke();
    const changes = [];
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const before = this.getHeightAt(x, y);
        if (before !== TERRAIN_CONFIG.DEFAULT_HEIGHT) {
          changes.push({ x, y, before, after: TERRAIN_CONFIG.DEFAULT_HEIGHT });
        }
      }
    }
    if (!changes.length) return false;
    return this._commitChanges(changes, 'Reset terrain');
  }

  clearMap() {
    this.cancelBrushStroke();
    const changes = [];
    for (let y = 0; y < this.rows; y++)
      for (let x = 0; x < this.cols; x++) {
        const before = this.getHeightAt(x, y);
        if (before !== TERRAIN_CONFIG.DEFAULT_HEIGHT)
          changes.push({ x, y, before, after: TERRAIN_CONFIG.DEFAULT_HEIGHT });
      }
    const beforeGeometry = this.geometry.save();
    const afterGeometry = { version: 1, volumes: [] };
    const geometryChanged = JSON.stringify(beforeGeometry) !== JSON.stringify(afterGeometry);
    const recipeChanged = this._cavern !== null || this._generationRecipe !== null;
    const beforeDifficulty = this.geometry.difficultTerrain;
    if (!changes.length && !geometryChanged && !recipeChanged && !beforeDifficulty.length)
      return false;
    let geometry;
    let receipt;
    if (geometryChanged || recipeChanged) {
      geometry = this._validatedGeometry(afterGeometry, {
        clearingMap: true,
        cavernGeneration: true,
        previousCavern: this._cavern ? normalizeCavernRecipe(this._cavern) : null,
      });
      receipt = this._geometryReceipts.get(geometry);
      this._applyValidatedGeometry(geometry);
    }
    this.geometry.setDifficultTerrain([]);
    if (changes.length)
      this._dataStore.setMany(
        changes.map(({ x, y, after }) => ({ x, y, height: after })),
        { commit: true }
      );
    const before = {
      cavern: this._cavern ? normalizeCavernRecipe(this._cavern) : null,
      generationRecipe: this._generationRecipe
        ? JSON.parse(JSON.stringify(this._generationRecipe))
        : null,
    };
    this._cavern = null;
    this._generationRecipe = null;
    this._undo.push({
      label: 'Clear map',
      changes,
      ...(beforeDifficulty.length ? { difficulty: { before: beforeDifficulty, after: [] } } : {}),
      ...(geometry
        ? {
            geometry: { before: beforeGeometry, after: afterGeometry },
            ...(receipt ? { context: { before: receipt.before, after: receipt.after } } : {}),
          }
        : {}),
      terrain: {
        before,
        after: { cavern: null, generationRecipe: null },
      },
    });
    if (this._undo.length > TERRAIN_CONFIG.HISTORY_LIMIT) this._undo.shift();
    this._redo = [];
    this._changed(geometry ? 'geometry' : 'terrain');
    return true;
  }

  isValidGridPosition(x, y) {
    return (
      Number.isInteger(x) &&
      Number.isInteger(y) &&
      x >= 0 &&
      y >= 0 &&
      x < this.cols &&
      y < this.rows
    );
  }

  getHeightAt(x, y) {
    return this._dataStore.get(x, y);
  }

  setHeightAt(x, y, height) {
    this._validatePosition(x, y);
    if (!Number.isFinite(height)) throw new TypeError('Terrain height must be finite');
    if (this._stroke) throw new Error('Finish or cancel the terrain preview before editing');
    const after = TerrainHeightUtils.clampHeight(height);
    const before = this.getHeightAt(x, y);
    if (after === before) return false;
    return this._commitChanges([{ x, y, before, after }], 'Set terrain height');
  }

  setTool(tool) {
    if (!['raise', 'lower', 'wall', 'difficult', 'clear-difficult'].includes(tool)) {
      throw new RangeError(`Unknown terrain tool: ${tool}`);
    }
    this.setConstructionTool(null);
    if (this.tool === tool) return;
    this._changeBrush(() => this._brush.setTool(tool));
  }

  get constructionTool() {
    return this._constructionTool;
  }

  setConstructionTool(tool) {
    if (tool !== null && tool !== 'select' && !STRUCTURE_TYPES.some((type) => type.kind === tool))
      throw new Error('Choose a supported construction tool');
    if (this._constructionTool === tool) return;
    this.cancelBrushStroke();
    this._constructionTool = tool;
    if (tool) {
      this._selectedPlaceable = null;
      this._placeableRemovalMode = false;
    }
    this._editorChanged();
  }

  setBrushSize(size) {
    const normalized = normalizeBrushSize(size);
    if (this.brushSize === normalized) return;
    this._changeBrush(() => {
      this._brush.brushSize = normalized;
    });
  }

  increaseBrush() {
    this.setBrushSize(this.brushSize + 1);
  }

  decreaseBrush() {
    this.setBrushSize(this.brushSize - 1);
  }

  setWallTopLevel(level) {
    if (
      !Number.isInteger(level) ||
      level < TERRAIN_CONFIG.MIN_HEIGHT ||
      level > TERRAIN_CONFIG.MAX_HEIGHT
    ) {
      throw new RangeError('Wall top level must be an integer within the terrain range');
    }
    if (this.wallTopLevel === level) return;
    this._brush.setWallTopLevel(level);
    this._refreshWallPreview();
  }

  setWallFillMode(mode) {
    if (!['filled', 'outline'].includes(mode)) {
      throw new RangeError('Wall box style must be Filled or Outline');
    }
    if (this.wallFillMode === mode) return;
    this._brush.setWallFillMode(mode);
    this._refreshWallPreview();
  }

  getBrushFootprint(x, y) {
    return this._brush.getFootprintCells(x, y);
  }

  getPlaceableBrushFootprint(x, y) {
    return computeBrushFootprint(x, y, this._ptBrushSize, {
      cols: this.cols,
      rows: this.rows,
    });
  }

  setPlaceableBrushSize(size) {
    this._ptBrushSize = normalizeBrushSize(size);
    this._editorChanged();
    this._refreshPreview();
  }

  beginBrushStroke(x, y) {
    this._validatePosition(x, y);
    this.cancelBrushStroke();
    this._stroke = {
      changes: new Map(),
      lastCell: null,
      difficulty: ['difficult', 'clear-difficult'].includes(this.tool),
    };
    if (this.tool === 'wall') this._brush.beginWallStroke(x, y);
    return this.updateBrushStroke(x, y);
  }

  updateBrushStroke(x, y) {
    this._validatePosition(x, y);
    if (!this._stroke) throw new Error('A terrain preview must begin before it can be updated');
    const key = `${x},${y}`;
    if (this._stroke.lastCell === key) return false;
    if (this.tool === 'wall') this._stroke.changes.clear();
    let changed = false;
    for (const cell of this.getBrushFootprint(x, y)) {
      const cellKey = `${cell.x},${cell.y}`;
      const previous = this._stroke.changes.get(cellKey);
      const before =
        previous?.before ??
        (this._stroke.difficulty
          ? this.geometry.movementTerrain.isDifficult({
              x: (cell.x + 0.5) * 5,
              y: 0,
              z: (cell.y + 0.5) * 5,
            })
          : this.getHeightAt(cell.x, cell.y));
      const current = previous?.after ?? before;
      const after = this._stroke.difficulty
        ? this.tool === 'difficult'
        : this._brush.getPreviewHeight(cell.x, cell.y, current);
      this._stroke.changes.set(cellKey, { ...cell, before, after });
      changed ||= after !== current;
    }
    this._stroke.lastCell = key;
    this._hover = { x, y };
    this._editorChanged();
    this._refreshPreview();
    return changed;
  }

  applyBrushAt(x, y) {
    if (this._stroke) return this.updateBrushStroke(x, y);
    this.beginBrushStroke(x, y);
    return this.commitBrushStroke();
  }

  commitBrushStroke() {
    if (!this._stroke) return false;
    const difficulty = this._stroke.difficulty;
    const changes = [...this._stroke.changes.values()].filter((cell) => cell.before !== cell.after);
    this._stroke = null;
    this._brush.cancelWallStroke();
    if (!changes.length) {
      this._editorChanged();
      this._refreshPreview();
      return false;
    }
    if (difficulty) {
      const cells = new Map(
        this.geometry.difficultTerrain.map((cell) => [`${cell.gridX},${cell.gridY}`, cell])
      );
      for (const { x, y, after } of changes) {
        if (after) cells.set(`${x},${y}`, { gridX: x, gridY: y });
        else cells.delete(`${x},${y}`);
      }
      this._commitDifficultTerrain(
        [...cells.values()],
        this.tool === 'difficult' ? 'Paint difficult ground' : 'Erase difficult ground'
      );
      this._emit('brushCommitted', {
        affectedCells: changes.map(({ x, y }) => ({ x, y, height: this.getHeightAt(x, y) })),
      });
      return true;
    }
    const label = { raise: 'Raise terrain', lower: 'Lower terrain', wall: 'Draw terrain wall' }[
      this.tool
    ];
    this._commitChanges(changes, label);
    this._emit('brushCommitted', {
      affectedCells: changes.map(({ x, y, after }) => ({ x, y, height: after })),
    });
    return true;
  }

  cancelBrushStroke() {
    const pending = !!this._stroke;
    this._stroke = null;
    this._brush.cancelWallStroke();
    this.clearBrushPreview();
    if (pending) this._editorChanged();
    return pending;
  }

  moveBrushTo(x, y) {
    this._validatePosition(x, y);
    this._hover = { x, y };
    this._refreshPreview();
  }

  clearBrushPreview() {
    this._hover = null;
    this._emit('brushMoved', { cells: [] });
  }

  undo() {
    if (this._stroke) return this.cancelBrushStroke();
    const edit = this._undo.at(-1);
    if (!edit) return false;
    const geometry =
      edit.geometry && this._validatedGeometry(edit.geometry.before, edit.context?.before);
    if (geometry) this._applyValidatedGeometry(geometry);
    if (edit.difficulty) this.geometry.setDifficultTerrain(edit.difficulty.before);
    if (edit.terrain) {
      this._cavern = edit.terrain.before.cavern;
      this._generationRecipe = edit.terrain.before.generationRecipe;
    }
    this._undo.pop();
    this._redo.push(edit);
    if (edit.geometry && !edit.changes?.length) {
      this._changed(edit.difficulty ? 'difficultTerrain' : 'geometry');
      return true;
    }
    const changes = (edit.changes || []).map(({ x, y, before, after }) => ({
      x,
      y,
      before: after,
      after: before,
    }));
    if (!changes.length) {
      this._changed(edit.difficulty ? 'difficultTerrain' : 'terrain');
      return true;
    }
    return this._commitChanges(changes, edit.label, { history: false, kind: 'undo' });
  }

  redo() {
    if (this._stroke) return false;
    const edit = this._redo.at(-1);
    if (!edit) return false;
    const geometry =
      edit.geometry && this._validatedGeometry(edit.geometry.after, edit.context?.after);
    if (geometry) this._applyValidatedGeometry(geometry);
    if (edit.difficulty) this.geometry.setDifficultTerrain(edit.difficulty.after);
    this._redo.pop();
    this._undo.push(edit);
    if (edit.terrain) {
      this._cavern = edit.terrain.after.cavern;
      this._generationRecipe = edit.terrain.after.generationRecipe;
    }
    if (edit.geometry && !edit.changes?.length) {
      this._changed(edit.difficulty ? 'difficultTerrain' : 'geometry');
      return true;
    }
    if (!edit.changes?.length) {
      this._changed(edit.difficulty ? 'difficultTerrain' : 'terrain');
      return true;
    }
    return this._commitChanges(edit.changes, edit.label, { history: false, kind: 'redo' });
  }

  setBiome(biomeKey, options = {}) {
    validateBiome(biomeKey);
    const seed = options.seed ?? this._biomeSeed;
    validateSeed(seed);
    if (
      options.generateIfFlat !== false &&
      !this.isActive &&
      isAllDefaultHeight(this._dataStore.working) &&
      biomeKey !== null
    ) {
      return this.generateBiomeElevation(biomeKey, { ...options, seed });
    }
    this._biomeKey = biomeKey;
    if (
      this._selectedPlaceable &&
      this._biomeKey &&
      !isAssetAllowedInBiome(this._selectedPlaceable, this._biomeKey)
    )
      this._selectedPlaceable = null;
    if (this._generationRecipe?.biomeKey !== biomeKey) this._generationRecipe = null;
    this._biomeSeed = seed;
    this._emit('biomeChanged', { biomeKey, biomeSeed: seed });
    this.refreshAppearance();
    return true;
  }

  generateBiomeElevationIfFlat(biomeKey, options = {}) {
    if (this.isActive || this.isGenerating || !isAllDefaultHeight(this._dataStore.working)) {
      return false;
    }
    return this.generateBiomeElevation(biomeKey, options);
  }

  planBiomeGeneration(
    biomeKey,
    options = {},
    { cols = this.cols, rows = this.rows, clear = false } = {}
  ) {
    if (this.isActive || this.isGenerating)
      throw new Error('Finish terrain editing before planning biome generation');
    validateDimensions(cols, rows);
    if (typeof clear !== 'boolean') throw new TypeError('Generation clearing must be explicit');
    if (!clear && (cols !== this.cols || rows !== this.rows))
      throw new Error('Clear the map before planning generation at a different grid size');
    return this._planBiomeGeneration(biomeKey, options, { cols, rows, clear });
  }

  _planBiomeGeneration(
    biomeKey,
    options,
    { cols = this.cols, rows = this.rows, clear = false } = {}
  ) {
    validateBiome(biomeKey);
    if (biomeKey === null) throw new Error('Choose a biome before generating terrain');
    if (options.structures !== undefined && typeof options.structures !== 'boolean')
      throw new TypeError('Structure generation must be enabled or disabled');
    if (options.densityMultiplier !== undefined) validateDensity(options.densityMultiplier);
    if (options.assetPack !== undefined && !supportsBiomeSceneryPack(options.assetPack, biomeKey))
      throw new TypeError('The selected scenery source is unavailable for this biome');
    if (
      options.cavernExitCount !== undefined &&
      (!Number.isInteger(options.cavernExitCount) ||
        options.cavernExitCount < 1 ||
        options.cavernExitCount > 4)
    )
      throw new TypeError('Cavern entrance count must be between one and four');
    if (
      options.dungeonRoomCount !== undefined &&
      (!Number.isInteger(options.dungeonRoomCount) ||
        options.dungeonRoomCount < DUNGEON_ROOM_COUNT.min ||
        options.dungeonRoomCount > DUNGEON_ROOM_COUNT.max)
    )
      throw new TypeError('Dungeon room count must be between one and sixteen');
    if (
      options.cavernKind !== undefined &&
      !['main', 'chamber', 'tunnel'].includes(options.cavernKind)
    )
      throw new TypeError('Choose a valid cavern area kind');
    const seed = options.seed ?? this._biomeSeed;
    validateSeed(seed);
    const hint = getBiomeElevationScaleHint(biomeKey);
    const heights = generateBiomeElevationField(biomeKey, rows, cols, {
      ...options,
      seed,
      elevationUnit: hint,
    });
    validateHeights(heights);
    const previous = this.save();
    const plan = generateBiomeStructures({
      biomeKey,
      seed,
      heights,
      previousHeights: clear
        ? TerrainHeightUtils.createHeightArray(rows, cols, TERRAIN_CONFIG.DEFAULT_HEIGHT)
        : previous.heights,
      geometry: clear ? { version: 1, volumes: [] } : this.geometry.save(),
      feetPerLevel: this._feetPerLevel,
      cavernExits: options.cavernManualExits || [],
      cavernExitCount: options.cavernExitCount ?? null,
      cavernKind: options.cavernKind ?? 'main',
      dungeonRoomCount: options.dungeonRoomCount ?? DUNGEON_ROOM_COUNT.default,
      layoutFamily: options.layoutFamily ?? null,
      outerWards: options.outerWards ?? true,
      assetPack: options.assetPack ?? 'standard',
      enabled:
        options.structures === undefined ? this._structureGenerationEnabled : options.structures,
    });
    const densityMultiplier = options.densityMultiplier ?? this._treeDensityMultiplier;
    const getHeightAt = (x, y) => plan.heights[y][x];
    const plannedTerrain = {
      cols,
      rows,
      cavern: plan.cavern ?? null,
      getHeightAt,
      geometry: {
        getStructures: () => plan.geometry.structures || [],
        save: () => plan.geometry,
      },
    };
    const flora = planBiomePopulation(
      {
        gameManager: { cols, rows, terrainEngine: plannedTerrain },
        getTerrainHeight: getHeightAt,
        getTreeDensityMultiplier: () => densityMultiplier,
        _biomeSeed: seed,
        assetPack: options.assetPack,
      },
      biomeKey,
      seed
    );
    const placements = [...(plan.placements || []), ...flora];
    return {
      ...plan,
      biomeKey,
      seed,
      hint,
      previous,
      placements,
      generationRecipe: normalizeGenerationRecipe(biomeKey, options),
      densityMultiplier,
      elevationScale: plan.geometry.volumes.length ? this._elevationScale : hint,
    };
  }

  generateBiomeElevation(biomeKey, options = {}) {
    if (this.isActive || this.isGenerating) return false;
    this._isGenerating = true;
    const previousDensity = this._treeDensityMultiplier;
    let completed = false;
    try {
      const plan = this._planBiomeGeneration(biomeKey, options);
      const { seed, hint, previous } = plan;
      if (options.densityMultiplier !== undefined)
        this._treeDensityMultiplier = options.densityMultiplier;
      const replacingGeneratedJoins = previous.geometry?.volumes.some(
        (volume) => volume.source === 'generated' && volume.id.startsWith('compound-opening-')
      );
      const protectAuthoredCellars = [previous.geometry, plan.geometry].some((snapshot) =>
        snapshot?.structures?.some((spec) => spec.kind === 'cellar' && spec.building?.cellarLayout)
      );
      const cavernGeneration = !!(previous.cavern || plan.cavern);
      this.cancelBrushStroke();
      try {
        this._dataStore.restoreHeights(plan.heights);
        this._biomeKey = biomeKey;
        this._biomeSeed = seed;
        this._cavern = plan.cavern ?? null;
        const geometry = this._validatedGeometry(
          plan.geometry,
          plan.joins?.length ||
            replacingGeneratedJoins ||
            protectAuthoredCellars ||
            cavernGeneration
            ? {
                buildingJoins: plan.joins || [],
                replacingGeneratedJoins: true,
                protectAuthoredCellars,
                cavernGeneration,
                preserveCavernAreas: options.preserveCavernAreas === true,
                preserveOtherMaps: options.preserveOtherMaps === true,
                previousCavern: previous.cavern ?? null,
              }
            : options.preserveOtherMaps === true
              ? { preserveOtherMaps: true }
              : null
        );
        this._applyValidatedGeometry(geometry);
      } catch (error) {
        this._dataStore.restoreHeights(previous.heights);
        this._biomeKey = previous.biomeKey;
        this._biomeSeed = previous.biomeSeed;
        this._cavern = previous.cavern ?? null;
        this._geometry.invalidate();
        throw error;
      }
      this._biomeKey = biomeKey;
      if (
        this._selectedPlaceable &&
        !isAssetAllowedInBiome(this._selectedPlaceable, this._biomeKey)
      )
        this._selectedPlaceable = null;
      this._biomeSeed = seed;
      this._clearHistory();
      if (!this.geometry.hasVolumes && Number.isFinite(hint) && hint !== this._elevationScale) {
        this._elevationScale = hint;
        TerrainHeightUtils.setElevationUnit(hint);
        this._emit('scaleChanged', { elevationScale: hint });
      }
      this._emit('biomeChanged', { biomeKey, biomeSeed: seed });
      this._emit('biomeGenerated', { biomeKey, biomeSeed: seed, placements: plan.placements });
      this._generationRecipe = plan.generationRecipe;
      this._changed('generation');
      completed = true;
      return true;
    } finally {
      if (!completed) this._treeDensityMultiplier = previousDensity;
      this._isGenerating = false;
      this._editorChanged();
    }
  }

  setBiomeSeed(seed) {
    validateSeed(seed);
    this._biomeSeed = seed;
    this._emit('biomeChanged', { biomeKey: this.biomeKey, biomeSeed: seed });
    this.refreshAppearance();
  }

  get structureGenerationEnabled() {
    return this._structureGenerationEnabled;
  }

  setStructureGeneration(enabled) {
    if (typeof enabled !== 'boolean')
      throw new TypeError('Structure generation must be enabled or disabled');
    this._structureGenerationEnabled = enabled;
    this._changed('generationSettings');
  }

  setRichShadingEnabled(enabled) {
    this._richShadingEnabled = !!enabled;
    this.refreshAppearance();
  }

  setTreeDensityMultiplier(value) {
    validateDensity(value);
    if (this._treeDensityMultiplier === value) return;
    this._treeDensityMultiplier = value;
    this._changed('treeDensity');
  }

  setElevationScale(scale) {
    validateScale(scale);
    if (this._elevationScale === scale) return;
    this.cancelBrushStroke();
    this._elevationScale = scale;
    TerrainHeightUtils.setElevationUnit(scale);
    this._emit('scaleChanged', { elevationScale: scale });
    this._changed('scale');
  }

  refreshAppearance() {
    this._changed('appearance');
  }

  getSelectedPlaceable() {
    return this._selectedPlaceable;
  }

  setSelectedPlaceable(id) {
    if (this._placeableRemovalMode) return false;
    if (id !== null && id !== undefined && id !== '' && typeof id !== 'string') {
      throw new TypeError('A selected placeable must be a key or null');
    }
    if (id && this._biomeKey && !isAssetAllowedInBiome(id, this._biomeKey))
      throw new Error(`Terrain asset "${id}" is not allowed in biome "${this._biomeKey}"`);
    this.cancelBrushStroke();
    if (id) this._constructionTool = null;
    this._selectedPlaceable = id || null;
    this._editorChanged();
    return true;
  }

  isPlaceablesPanelVisible() {
    return this._placeablesPanelVisible;
  }

  setPlaceablesPanelVisible(visible) {
    this._placeablesPanelVisible = !!visible;
    if (!visible) this._selectedPlaceable = null;
    this.cancelBrushStroke();
    this._editorChanged();
  }

  setPlaceableRemovalMode(enabled) {
    this._placeableRemovalMode = !!enabled;
    if (enabled) this._selectedPlaceable = null;
    if (enabled) this._constructionTool = null;
    this.cancelBrushStroke();
    this._editorChanged();
  }

  isPlaceableRemovalMode() {
    return this._placeableRemovalMode;
  }

  emitPlaceableChanged(gridX, gridY, placeableId, variant = null) {
    this._validatePosition(gridX, gridY);
    if (placeableId && this._biomeKey && !isAssetAllowedInBiome(placeableId, this._biomeKey))
      throw new Error(`Terrain asset "${placeableId}" is not allowed in biome "${this._biomeKey}"`);
    this._emit('placeableChanged', { gridX, gridY, placeableId, variant });
  }

  configureGeometryScale(feetPerLevel) {
    if (!Number.isFinite(feetPerLevel) || feetPerLevel < 0) {
      throw new RangeError('Map geometry requires a finite non-negative terrain scale');
    }
    if (this._feetPerLevel !== feetPerLevel) {
      this._feetPerLevel = feetPerLevel;
      this.geometry.invalidate();
    }
  }

  configureGeometryBase(terrainThicknessFeet) {
    if (
      terrainThicknessFeet !== null &&
      (!Number.isFinite(terrainThicknessFeet) || terrainThicknessFeet <= 0)
    )
      throw new RangeError('A floor slab requires a positive finite thickness');
    this.geometry.terrainThicknessFeet = terrainThicknessFeet;
  }

  addVolume(volume, operation = 'add') {
    if (!['add', 'subtract'].includes(operation)) {
      throw new RangeError('Choose Add or Subtract for a volume edit');
    }
    return this.addVolumes([{ ...volume, operation }]);
  }

  addVolumes(volumes) {
    if (!Array.isArray(volumes) || volumes.length === 0) {
      throw new TypeError('At least one solid or cut volume is required');
    }
    this.cancelBrushStroke();
    const before = this.geometry.save();
    const after = {
      ...before,
      version: volumes.some((volume) => volume.throughTerrain) ? 4 : Math.max(3, before.version),
      volumes: [...before.volumes, ...volumes],
    };
    return this._commitGeometry(
      after,
      volumes.length > 1
        ? 'Add structure group'
        : volumes[0].operation === 'add'
          ? 'Add solid volume'
          : 'Carve volume'
    );
  }

  validateGeometryEdits(validate) {
    if (typeof validate !== 'function')
      throw new TypeError('Geometry validation requires a function');
    this._geometryValidators.add(validate);
    return () => this._geometryValidators.delete(validate);
  }

  participateInGeometryEdits(participant) {
    if (this._geometryParticipant)
      throw new Error('Geometry edits already have a world participant');
    if (typeof participant?.prepare !== 'function')
      throw new Error('Geometry edits require a prepare participant');
    this._geometryParticipant = participant;
    return () => {
      if (this._geometryParticipant === participant) this._geometryParticipant = null;
    };
  }

  _validatedGeometry(snapshot, context = null) {
    const geometry = this._createGeometry(this.cols, this.rows);
    geometry.load(snapshot);
    geometry.setDifficultTerrain(context?.clearingMap ? [] : this.geometry.difficultTerrain);
    if (geometry.hasCurves) geometry.getSolidCells();
    for (const validate of this._geometryValidators) validate(geometry, snapshot, context);
    const receipt = this._geometryParticipant?.prepare(geometry, context);
    if (receipt) this._geometryReceipts.set(geometry, receipt);
    return geometry;
  }

  _applyValidatedGeometry(geometry) {
    const before = this._geometry,
      receipt = this._geometryReceipts.get(geometry);
    this._geometry = geometry;
    try {
      receipt?.apply();
    } catch (error) {
      this._geometry = before;
      receipt?.rollback();
      throw error;
    }
    return receipt;
  }

  _commitGeometry(after, label, context = null) {
    after = rebuildHearthfoldCityWalls(after);
    const before = this.geometry.save();
    const geometry = this._validatedGeometry(after, context);
    const receipt = this._geometryReceipts.get(geometry);
    if (
      JSON.stringify(before) === JSON.stringify(geometry.save()) &&
      (!receipt || JSON.stringify(receipt.before) === JSON.stringify(receipt.after))
    )
      return false;
    this.cancelBrushStroke();
    this._applyValidatedGeometry(geometry);
    this._undo.push({
      label,
      geometry: { before, after },
      ...(receipt ? { context: { before: receipt.before, after: receipt.after } } : {}),
    });
    if (this._undo.length > TERRAIN_CONFIG.HISTORY_LIMIT) this._undo.shift();
    this._redo = [];
    this._changed('geometry');
    return true;
  }

  previewStructureSnap(id, changes, options = {}) {
    const snapshot = this.geometry.save(),
      original = snapshot.structures?.find((spec) => spec.id === id);
    let candidate;
    if (isHearthfoldCityWall(original)) {
      if (
        !changes ||
        typeof changes !== 'object' ||
        Array.isArray(changes) ||
        Object.keys(changes).some((key) => !['xFeet', 'zFeet', 'angleRadians'].includes(key))
      )
        throw new Error('A wall snap requires valid position or rotation changes');
      const snapped = snapHearthfoldCityWall(
        snapshot.structures,
        createStructure({ ...original, ...changes, source: 'manual' }),
        options
      );
      const next = replaceStructureGeometry(snapshot, snapped.structure);
      candidate = freezeConstructionPreview({
        ...snapped,
        geometry: rebuildHearthfoldCityWalls(next),
      });
    } else
      candidate = createBuildingSnapPreview(snapshot, id, changes, {
        ...options,
        source: 'manual',
      });
    const geometry = this._validatedGeometry(
        candidate.geometry,
        candidate.wallRun
          ? null
          : {
              buildingJoins: candidate.joins,
            }
      ),
      context = this._geometryReceipts.get(geometry)?.after,
      preview =
        context && !candidate.wallRun ? withBuildingSnapContext(candidate, context) : candidate;
    this._structureSnapPreviews.set(preview, {
      signature: JSON.stringify(this.save()),
      canceled: false,
      committed: false,
    });
    return preview;
  }

  cancelStructureSnap(preview) {
    const pending = this._structureSnapPreviews.get(preview);
    if (!pending || pending.canceled || pending.committed) return false;
    pending.canceled = true;
    return true;
  }

  commitStructureSnap(preview) {
    const pending = this._structureSnapPreviews.get(preview);
    if (!pending) throw new Error('Create a snap preview before applying it');
    if (pending.canceled) throw new Error('This building snap preview was canceled');
    if (pending.committed) throw new Error('This building snap preview was already applied');
    if (pending.signature !== JSON.stringify(this.save()))
      throw new Error('The map changed; preview the building snap again');
    const changed = this._commitGeometry(
      preview.geometry,
      preview.wallRun ? 'Connect native walls' : 'Join buildings',
      preview.wallRun ? null : { buildingJoins: preview.joins }
    );
    pending.committed = true;
    return changed;
  }

  removeBuildingJoins(volumeIds, context) {
    const before = this.geometry.save(),
      ids = new Set(volumeIds);
    if (
      !Array.isArray(volumeIds) ||
      !volumeIds.length ||
      ids.size !== volumeIds.length ||
      volumeIds.some(
        (id) =>
          typeof id !== 'string' ||
          !id.startsWith('compound-opening-') ||
          !before.volumes.some((volume) => volume.id === id && volume.operation === 'subtract')
      )
    )
      throw new Error('Choose valid connected-building openings to remove');
    return this._commitGeometry(
      { ...before, volumes: before.volumes.filter((volume) => !ids.has(volume.id)) },
      'Disconnect building interiors',
      context
    );
  }

  placeStructure(input) {
    const spec = createStructure(input);
    const before = this.geometry.save();
    if (this.geometry.getStructures().some((entry) => entry.id === spec.id))
      throw new Error('This structure ID is already on the map');
    return this._commitGeometry(
      {
        version: Math.max(3, before.version),
        structures: [...this.geometry.getStructures(), spec],
        volumes: [...before.volumes, ...structureVolumes(spec)],
      },
      `Build ${spec.kind}`
    );
  }

  resizeStructure(id, changes) {
    const structures = this.geometry.getStructures();
    const existing = structures.find((spec) => spec.id === id);
    if (!existing) throw new Error('Choose an editable structure on this map');
    if (
      Object.keys(changes).some(
        (key) =>
          ![
            'kind',
            'wallStairs',
            'wallStairVersion',
            'wallStairLayout',
            'wallStairDirection',
            'wallStairSide',
            'wallStairOffsetFeet',
            'wallStairExit',
            'heightFeet',
            'diameterFeet',
            'lengthFeet',
            'widthFeet',
            'style',
            'angleRadians',
            'opening',
            'openingWidthFeet',
            'openingHeightFeet',
            'openingShape',
            'ruined',
            'building',
            'xFeet',
            'zFeet',
            'name',
            'appearance',
          ].includes(key)
      )
    )
      throw new Error('Only structure dimensions, openings and appearance can be changed');
    if (
      changes.kind !== undefined &&
      changes.kind !== existing.kind &&
      (!['building', 'turret'].includes(existing.kind) ||
        !['building', 'turret'].includes(changes.kind))
    )
      throw new Error('Only a building or turret can change between rectangular and round bases');
    if (
      Object.entries(changes).every(([key, value]) =>
        value && typeof value === 'object'
          ? JSON.stringify(existing[key]) === JSON.stringify(value)
          : existing[key] === value
      )
    )
      return false;
    const adjusted = { ...existing, ...changes, source: 'manual' };
    if (adjusted.building && changes.heightFeet !== undefined)
      adjusted.building = buildingForHeight(adjusted.building, changes.heightFeet);
    const spec = createStructure(adjusted, { legacy: !adjusted.building });
    const before = this.geometry.save();
    return this._commitGeometry(replaceStructureGeometry(before, spec), `Resize ${spec.kind}`);
  }

  removeStructure(id) {
    const before = this.geometry.save();
    const structures = this.geometry.getStructures();
    if (!structures.some((spec) => spec.id === id))
      throw new Error('Choose an editable structure on this map');
    return this._commitGeometry(
      {
        version: Math.max(3, before.version),
        structures: structures.filter((spec) => spec.id !== id),
        volumes: before.volumes.filter((volume) => volume.structureId !== id),
      },
      'Remove structure'
    );
  }

  setVisibleLayers(layers) {
    if (
      layers !== null &&
      (!Array.isArray(layers) || layers.some((layer) => typeof layer !== 'string' || !layer.trim()))
    ) {
      throw new TypeError('Visible layers must be named layers or null for all layers');
    }
    this._visibleLayers = layers === null ? null : [...new Set(layers)];
    this._changed('visibility');
  }

  get movementMedia() {
    return this._movementMedia ?? null;
  }

  setMovementMedia(value) {
    const media = normalizeMovementMedia(value, {
      widthFeet: this.cols * 5,
      depthFeet: this.rows * 5,
    });
    this.cancelBrushStroke();
    this._movementMedia = media;
    this._changed('geometry');
  }

  save() {
    return {
      version: 1,
      heights: this._dataStore.base.map((row) => [...row]),
      ...(this.movementMedia ? { movementMedia: this.movementMedia } : {}),
      ...(this.geometry.difficultTerrain.length
        ? { difficultTerrain: this.geometry.difficultTerrain.map((cell) => ({ ...cell })) }
        : {}),
      biomeKey: this._biomeKey,
      biomeSeed: this._biomeSeed,
      elevationScale: this._elevationScale,
      treeDensityMultiplier: this._treeDensityMultiplier,
      richShadingEnabled: this._richShadingEnabled,
      ...(this._generationRecipe
        ? { generationRecipe: JSON.parse(JSON.stringify(this._generationRecipe)) }
        : {}),
      ...(this._cavern ? { cavern: normalizeCavernRecipe(this._cavern) } : {}),
      ...(!this._structureGenerationEnabled ? { structureGenerationEnabled: false } : {}),
      ...(this.geometry.hasVolumes || Number.isFinite(this.geometry.terrainThicknessFeet)
        ? { geometry: this.geometry.save() }
        : {}),
    };
  }

  load(state) {
    if (!state || (state.version !== undefined && state.version !== 1)) {
      throw new Error('Unsupported terrain snapshot version');
    }
    const { cols, rows } = validateHeights(state.heights);
    const movementMedia = normalizeMovementMedia(state.movementMedia, {
      widthFeet: cols * 5,
      depthFeet: rows * 5,
    });
    const geometry = this._createGeometry(cols, rows);
    if (state.geometry !== undefined) geometry.load(state.geometry);
    geometry.setDifficultTerrain(state.difficultTerrain);
    const biomeKey = state.biomeKey ?? null;
    const biomeSeed = state.biomeSeed ?? this._biomeSeed;
    const elevationScale = state.elevationScale ?? TERRAIN_CONFIG.ELEVATION_SHADOW_OFFSET;
    const treeDensity = state.treeDensityMultiplier ?? 1;
    const cavern = state.cavern === undefined ? null : normalizeCavernRecipe(state.cavern);
    const generationRecipe =
      state.generationRecipe === undefined
        ? null
        : validateGenerationRecipe(state.generationRecipe);
    if (
      state.structureGenerationEnabled !== undefined &&
      typeof state.structureGenerationEnabled !== 'boolean'
    )
      throw new TypeError('Saved structure generation must be enabled or disabled');
    validateBiome(biomeKey);
    validateSeed(biomeSeed);
    validateScale(elevationScale);
    validateDensity(treeDensity);
    if (state.richShadingEnabled !== undefined && typeof state.richShadingEnabled !== 'boolean') {
      throw new TypeError('Saved terrain shading state must be a boolean');
    }
    this.cancelBrushStroke();
    this.setConstructionTool(null);
    const resized = cols !== this.cols || rows !== this.rows;
    if (resized) this._dataStore.resize(cols, rows);
    this._dataStore.restoreHeights(state.heights);
    this._geometry = geometry;
    this._movementMedia = movementMedia;
    this._visibleLayers = null;
    this._biomeKey = biomeKey;
    if (
      this._selectedPlaceable &&
      this._biomeKey &&
      !isAssetAllowedInBiome(this._selectedPlaceable, this._biomeKey)
    )
      this._selectedPlaceable = null;
    this._generationRecipe = generationRecipe;
    this._cavern = cavern;
    this._biomeSeed = biomeSeed;
    this._elevationScale = elevationScale;
    this._treeDensityMultiplier = treeDensity;
    this._structureGenerationEnabled = state.structureGenerationEnabled ?? true;
    this._richShadingEnabled = state.richShadingEnabled ?? false;
    this._clearHistory();
    if (resized) this._emit('resized', { cols, rows });
    this._emit('biomeChanged', { biomeKey, biomeSeed });
    TerrainHeightUtils.setElevationUnit(elevationScale);
    this._emit('scaleChanged', { elevationScale, source: 'load' });
    this._changed('load');
  }

  getStatistics() {
    const heights = this._dataStore.working.flat();
    return {
      cols: this.cols,
      rows: this.rows,
      modifiedCells: heights.filter((height) => height !== TERRAIN_CONFIG.DEFAULT_HEIGHT).length,
      minHeight: Math.min(...heights),
      maxHeight: Math.max(...heights),
      tool: this.tool,
      brushSize: this.brushSize,
      active: this.isActive,
    };
  }

  onHeightChanged(callback) {
    return this._subscribe('heightChanged', callback);
  }
  onBrushMoved(callback) {
    return this._subscribe('brushMoved', callback);
  }
  onBrushCommitted(callback) {
    return this._subscribe('brushCommitted', callback);
  }
  onActivationChanged(callback) {
    return this._subscribe('activationChanged', callback);
  }
  onPlaceableChanged(callback) {
    return this._subscribe('placeableChanged', callback);
  }
  onBiomeChanged(callback) {
    return this._subscribe('biomeChanged', callback);
  }
  onBiomeGenerated(callback) {
    return this._subscribe('biomeGenerated', callback);
  }
  onResized(callback) {
    return this._subscribe('resized', callback);
  }
  onScaleChanged(callback) {
    return this._subscribe('scaleChanged', callback);
  }
  onChanged(callback) {
    return this._subscribe('changed', callback);
  }
  onEditorChanged(callback) {
    return this._subscribe('editorChanged', callback);
  }

  get cols() {
    return this._dataStore.cols;
  }
  get geometry() {
    return this._geometry;
  }
  get cavern() {
    return this._cavern ? normalizeCavernRecipe(this._cavern) : null;
  }
  get visibleLayers() {
    return this._visibleLayers === null ? null : [...this._visibleLayers];
  }

  _createGeometry(cols, rows) {
    return new TerrainGeometry({
      widthFeet: cols * 5,
      depthFeet: rows * 5,
      terrainThicknessFeet: this._geometry?.terrainThicknessFeet ?? null,
      getTerrainHeightFeet: (x, z) =>
        this.getHeightAt(Math.floor(x / 5), Math.floor(z / 5)) * this._feetPerLevel,
    });
  }
  get rows() {
    return this._dataStore.rows;
  }
  get isActive() {
    return this._isActive;
  }
  get hasPendingStroke() {
    return this._stroke !== null;
  }
  get isGenerating() {
    return this._isGenerating;
  }
  get biomeKey() {
    return this._biomeKey;
  }
  get biomeSeed() {
    return this._biomeSeed;
  }
  get elevationScale() {
    return this._elevationScale;
  }
  get tool() {
    return this._brush.tool;
  }
  get brushSize() {
    return this._brush.brushSize;
  }
  get wallTopLevel() {
    return this._brush.wallTopLevel;
  }
  get wallFillMode() {
    return this._brush.wallFillMode;
  }
  get ptBrushSize() {
    return this._ptBrushSize;
  }
  get treeDensityMultiplier() {
    return this._treeDensityMultiplier;
  }
  get canUndo() {
    return this.hasPendingStroke || this._undo.length > 0;
  }
  get canRedo() {
    return !this.hasPendingStroke && this._redo.length > 0;
  }

  captureHistory() {
    if (this.hasPendingStroke)
      throw new Error('Finish the terrain stroke before capturing history');
    return { engine: this, terrain: this.save(), undo: [...this._undo], redo: [...this._redo] };
  }

  restoreHistory(checkpoint) {
    if (
      checkpoint?.engine !== this ||
      !Array.isArray(checkpoint.undo) ||
      !Array.isArray(checkpoint.redo) ||
      this.hasPendingStroke ||
      !sameJsonValue(checkpoint.terrain, this.save())
    )
      throw new Error('Terrain history does not match the restored map');
    this._undo = [...checkpoint.undo];
    this._redo = [...checkpoint.redo];
    this._editorChanged();
  }

  get generationRecipe() {
    return this._generationRecipe ? JSON.parse(JSON.stringify(this._generationRecipe)) : null;
  }
  get undoLabel() {
    return this.hasPendingStroke ? 'Cancel preview' : this._undo.at(-1)?.label;
  }
  get redoLabel() {
    return this._redo.at(-1)?.label;
  }

  _validatePosition(x, y) {
    if (!this.isValidGridPosition(x, y)) {
      throw new RangeError(`Terrain position (${x}, ${y}) is outside the grid`);
    }
  }

  _changeBrush(change) {
    const hover = this._hover;
    this.cancelBrushStroke();
    change();
    this._hover = hover;
    this._editorChanged();
    this._refreshPreview();
  }

  _refreshWallPreview() {
    if (this._stroke && this.tool === 'wall' && this._hover) {
      this._stroke.lastCell = null;
      this.updateBrushStroke(this._hover.x, this._hover.y);
    } else {
      this._editorChanged();
      this._refreshPreview();
    }
  }

  _commitDifficultTerrain(cells, label) {
    const before = this.geometry.difficultTerrain;
    if (!this.geometry.setDifficultTerrain(cells)) return false;
    this._undo.push({ label, difficulty: { before, after: this.geometry.difficultTerrain } });
    if (this._undo.length > TERRAIN_CONFIG.HISTORY_LIMIT) this._undo.shift();
    this._redo = [];
    this._changed('difficultTerrain');
    this._refreshPreview();
    return true;
  }

  _commitChanges(changes, label, { history = true, kind = 'edit' } = {}) {
    if (!changes.length) return false;
    this._dataStore.setMany(
      changes.map(({ x, y, after }) => ({ x, y, height: after })),
      { commit: true }
    );
    this.geometry.invalidate();
    if (history) {
      this._undo.push({ label, changes });
      if (this._undo.length > TERRAIN_CONFIG.HISTORY_LIMIT) this._undo.shift();
      this._redo = [];
    }
    for (const { x, y, after } of changes)
      this._emit('heightChanged', { gridX: x, gridY: y, height: after });
    this._changed(kind, changes);
    this._refreshPreview();
    return true;
  }

  _clearHistory() {
    this._undo = [];
    this._redo = [];
  }

  _refreshPreview() {
    if (!this._hover) return;
    const { x, y } = this._hover;
    const placeable =
      this._placeableRemovalMode || (this._selectedPlaceable && this._placeablesPanelVisible);
    const cells = this._stroke
      ? [...this._stroke.changes.values()].map(({ x, y, before, after }) => ({
          x,
          y,
          currentHeight: this._stroke.difficulty ? this.getHeightAt(x, y) : before,
          previewHeight: this._stroke.difficulty ? this.getHeightAt(x, y) : after,
          ...(this._stroke.difficulty ? { difficult: after } : {}),
        }))
      : (placeable ? this.getPlaceableBrushFootprint(x, y) : this.getBrushFootprint(x, y)).map(
          (cell) => {
            const currentHeight = this.getHeightAt(cell.x, cell.y);
            return {
              ...cell,
              currentHeight,
              previewHeight: placeable
                ? currentHeight
                : this._brush.getPreviewHeight(cell.x, cell.y, currentHeight),
            };
          }
        );
    this._emit('brushMoved', {
      gridX: x,
      gridY: y,
      cells,
      tool: this.tool,
      heightStep: placeable ? 0 : this._brush.heightStep,
    });
  }

  _editorChanged() {
    this._emit('editorChanged', {
      active: this.isActive,
      tool: this.tool,
      brushSize: this.brushSize,
      wallTopLevel: this.wallTopLevel,
      wallFillMode: this.wallFillMode,
      pending: this.hasPendingStroke,
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      undoLabel: this.undoLabel,
      redoLabel: this.redoLabel,
    });
  }

  _changed(kind, changes = []) {
    if (
      ![
        'geometry',
        'appearance',
        'visibility',
        'treeDensity',
        'generationSettings',
        'difficultTerrain',
      ].includes(kind)
    )
      this.geometry.invalidate();
    this._editorChanged();
    this._emit('changed', {
      kind,
      affectedCells: changes.map(({ x, y, after }) => ({ x, y, height: after })),
    });
  }

  _subscribe(event, callback) {
    if (typeof callback !== 'function') throw new TypeError('Terrain listeners must be functions');
    this._listeners[event].add(callback);
    return () => this._listeners[event].delete(callback);
  }

  _emit(event, payload) {
    for (const callback of [...this._listeners[event]]) {
      try {
        callback(payload);
      } catch (error) {
        logger.log(LOG_LEVEL.ERROR, `Terrain listener failed: ${event}`, LOG_CATEGORY.SYSTEM, {
          error,
        });
      }
    }
  }
}
