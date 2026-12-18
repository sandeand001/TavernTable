import { normalizeVolumeShape, volumeCell, volumeIntervalAt } from './TerrainVolumeShape.js';
import { createStructure } from './ConstructionBlueprints.js';
import { wallStairLayout } from './WallStairs.js';
import { CONSTRUCTION_MATERIALS } from '../config/biome/ConstructionPalettes.js';
import { FootprintIndex } from './FootprintIndex.js';
import { createDifficultTerrainContext } from './DifficultTerrain.js';
import { sameJsonValue } from '../utils/JsonValue.js';
import { getHearthfoldVillageSupport } from '../config/assets/HearthfoldVillageAssets.js';
import { gatehouseRoofNavigationPoints } from './HearthfoldGatehouseRoof.js';
import {
  isHearthfoldCityWall,
  hearthfoldWallRunLayouts,
  hearthfoldCityWallNavigationPoints,
} from './HearthfoldCityWalls.js';
import {
  createBoxCell,
  subtractCell,
  boundsOverlap,
  boundsIntersectSolid,
  clipCellToBounds,
  sweptBodyCell,
  clipCell,
  isAxisAlignedSolid,
  sweptBodyIntersectsSolid,
} from './ConvexGeometry.js';

const polyhedronSupportCurves = new WeakMap();

function finitePoint(point) {
  return point && ['x', 'y', 'z'].every((axis) => Number.isFinite(point[axis]));
}

function cloneBounds(bounds) {
  return { min: { ...bounds.min }, max: { ...bounds.max } };
}

function terrainCuts(extent) {
  const values = new Set([0, extent]);
  for (let value = 5; value < extent; value += 5) values.add(value);
  return values;
}

function terrainAxes({ widthFeet, depthFeet }) {
  return {
    x: [...terrainCuts(widthFeet)].sort((a, b) => a - b),
    z: [...terrainCuts(depthFeet)].sort((a, b) => a - b),
  };
}

function freezeCells(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value) || Object.isFrozen(value)) return;
  seen.add(value);
  for (const child of Object.values(value)) freezeCells(child, seen);
  Object.freeze(value);
}

function mergeSpans(spans) {
  spans.sort((a, b) => a.bottom - b.bottom || b.top - a.top);
  const merged = [];
  for (const span of spans) {
    const previous = merged.at(-1);
    if (!previous || span.bottom > previous.top) {
      merged.push({ ...span });
    } else if (span.top > previous.top) {
      previous.top = span.top;
      previous.id = span.id;
      previous.layerId = span.layerId;
      if (span.structureId) {
        previous.structureId = span.structureId;
      } else {
        delete previous.structureId;
      }
      for (const key of ['materialRole', 'materialColor', 'materialStyle', 'source'])
        if (span[key] !== undefined) previous[key] = span[key];
        else delete previous[key];
    } else if (span.top === previous.top && span.materialColor !== undefined) {
      for (const key of ['materialRole', 'materialColor', 'materialStyle', 'source'])
        if (span[key] !== undefined) previous[key] = span[key];
    }
  }
  return merged;
}

function volumeSnapshot(volume) {
  return {
    ...volume,
    bounds: cloneBounds(volume.bounds),
    ...(volume.shape
      ? {
          shape: JSON.parse(JSON.stringify(volume.shape)),
        }
      : {}),
  };
}

export class TerrainGeometry {
  constructor({
    widthFeet,
    depthFeet,
    getTerrainHeightFeet,
    terrainThicknessFeet = null,
    difficultTerrain = [],
    includeTerrain = true,
  }) {
    if (typeof includeTerrain !== 'boolean')
      throw new TypeError('Map geometry requires an explicit native-ground policy');
    if (
      !(widthFeet > 0) ||
      !Number.isFinite(widthFeet) ||
      !(depthFeet > 0) ||
      !Number.isFinite(depthFeet) ||
      typeof getTerrainHeightFeet !== 'function'
    ) {
      throw new TypeError('Map geometry requires finite dimensions and a terrain-height query');
    }
    if (
      terrainThicknessFeet !== null &&
      (!Number.isFinite(terrainThicknessFeet) || terrainThicknessFeet <= 0)
    )
      throw new RangeError('A floor slab requires a positive finite thickness');
    this.widthFeet = widthFeet;
    this.depthFeet = depthFeet;
    this.includeTerrain = includeTerrain;
    this._movementTerrain = createDifficultTerrainContext({
      widthFeet,
      depthFeet,
      cells: difficultTerrain,
    });
    this._terrainThicknessFeet = terrainThicknessFeet;
    this._getTerrainHeightFeet = getTerrainHeightFeet;
    this._revision = 0;
    this._operations = new Map();
    this._structures = new Map();
    this._constructionDetailsSignature = '[]';
    this._cells = new Map();
    this._solidCells = null;
    this._collisionCells = null;
    this._localSolidCells = null;
    this._volumeIndex = null;
    this._solidCellIndexes = new Map();
    this._hasCurves = null;
  }

  addSolid(solid) {
    this._addOperation(solid, 'add');
  }

  carve(volume) {
    this._addOperation(volume, 'subtract');
  }

  _addOperation(
    {
      id,
      layerId = 'ground',
      bounds,
      shape,
      structureId,
      materialRole,
      materialColor,
      materialStyle,
      source,
      throughTerrain,
    },
    operation
  ) {
    if (
      typeof id !== 'string' ||
      !id.trim() ||
      id === 'terrain' ||
      typeof layerId !== 'string' ||
      !layerId.trim()
    ) {
      throw new TypeError('Map solids require a unique ID and a level layer');
    }
    if (this._operations.has(id)) throw new Error(`Map volume "${id}" already exists`);
    if (
      !finitePoint(bounds?.min) ||
      !finitePoint(bounds?.max) ||
      ['x', 'y', 'z'].some((axis) => bounds.min[axis] >= bounds.max[axis]) ||
      bounds.min.x < 0 ||
      bounds.min.z < 0 ||
      bounds.max.x > this.widthFeet ||
      bounds.max.z > this.depthFeet
    ) {
      throw new RangeError('Map solid bounds must be finite, ordered and inside the board');
    }
    const normalized = normalizeVolumeShape(shape, bounds);
    if (
      structureId !== undefined &&
      (!this._structures.has(structureId) || materialRole === undefined)
    )
      throw new Error('A constructed volume must reference a saved structure and material role');
    if (
      (materialRole !== undefined &&
        !['masonry', 'roof', 'rock', 'trim', 'accent', 'paving', 'timber', 'grass'].includes(
          materialRole
        )) ||
      (materialColor !== undefined &&
        (!Number.isInteger(materialColor) || materialColor < 0 || materialColor > 0xffffff)) ||
      (materialStyle !== undefined && !Object.hasOwn(CONSTRUCTION_MATERIALS, materialStyle)) ||
      (source !== undefined && !['manual', 'generated'].includes(source))
    )
      throw new Error('Map volume appearance or ownership metadata is invalid');
    if (
      throughTerrain !== undefined &&
      (throughTerrain !== true ||
        operation !== 'subtract' ||
        (normalized && normalized.kind !== 'prism') ||
        structureId)
    )
      throw new Error(
        'A through-terrain opening must be an unstructured rectangular cut or convex prism'
      );
    const volume = {
      id,
      layerId,
      bounds: cloneBounds(bounds),
      operation,
      ...(normalized ? { shape: normalized } : {}),
      ...(structureId ? { structureId } : {}),
      ...(materialRole !== undefined ? { materialRole } : {}),
      ...(materialColor !== undefined ? { materialColor } : {}),
      ...(materialStyle !== undefined ? { materialStyle } : {}),
      ...(source !== undefined ? { source } : {}),
      ...(throughTerrain === true ? { throughTerrain: true } : {}),
    };
    const cell = volumeCell(volume);
    this._operations.set(id, volume);
    this._cells.set(id, cell);
    this.invalidate();
  }

  getSolidSpansAt(x, z, visibleLayers = null) {
    this._validatePosition(x, z);
    const terrainHeight = this._getTerrainHeightFeet(x, z);
    if (!Number.isFinite(terrainHeight)) throw new Error('The terrain support height is invalid');
    let spans =
      this.includeTerrain && (!visibleLayers || visibleLayers.includes('ground'))
        ? [
            {
              bottom:
                this.terrainThicknessFeet === null
                  ? -Infinity
                  : terrainHeight - this.terrainThicknessFeet,
              top: terrainHeight,
              id: 'terrain',
              layerId: 'ground',
            },
          ]
        : [];
    this._volumeIndex ??= new FootprintIndex(this._operations.values());
    // Independently transformed, adjoining half-open footprints can disagree by
    // one floating-point step. Resolve the inclusive edge in the correct bucket
    // without shifting the sample along a slope or extending an exclusive edge.
    const edgeX = x + x * Number.EPSILON;
    const edgeZ = z + z * Number.EPSILON;
    const volumes = this._volumeIndex.atPoint(edgeX, edgeZ);
    for (const volume of volumes) {
      if (volume.operation === 'add' && visibleLayers && !visibleLayers.includes(volume.layerId))
        continue;
      const { min } = volume.bounds;
      const interval = volumeIntervalAt(
        volume,
        this._cells.get(volume.id),
        x < min.x && min.x <= edgeX ? min.x : x,
        z < min.z && min.z <= edgeZ ? min.z : z
      );
      if (interval) {
        const { top } = interval;
        const bottom = volume.throughTerrain ? -Infinity : interval.bottom;
        if (volume.operation === 'add') {
          spans = mergeSpans([
            ...spans,
            {
              bottom,
              top,
              id: volume.id,
              layerId: volume.layerId,
              ...(volume.structureId ? { structureId: volume.structureId } : {}),
              ...(volume.materialRole !== undefined ? { materialRole: volume.materialRole } : {}),
              ...(volume.materialColor !== undefined
                ? { materialColor: volume.materialColor }
                : {}),
              ...(volume.materialStyle !== undefined
                ? { materialStyle: volume.materialStyle }
                : {}),
              ...(volume.source !== undefined ? { source: volume.source } : {}),
            },
          ]);
        } else {
          spans = spans.flatMap((span) => {
            if (top <= span.bottom || bottom >= span.top) return [span];
            const result = [];
            if (bottom > span.bottom)
              result.push({
                ...span,
                top: bottom,
                id: `${volume.id}:floor`,
                layerId: volume.layerId,
              });
            if (top < span.top) result.push({ ...span, bottom: top });
            return result;
          });
        }
      }
    }
    return spans.filter((span) => span.top - span.bottom > 1e-7);
  }

  getSurfacesAt(x, z) {
    const spans = this.getSolidSpansAt(x, z);
    return spans.map((span, index) => ({
      id: span.id,
      heightFeet: span.top,
      ceilingFeet: spans[index + 1]?.bottom ?? null,
      layerId: span.layerId,
    }));
  }

  findSupport(x, z, { belowFeet = Infinity, clearanceFeet = 0, surfaceId = null } = {}) {
    if (
      (!Number.isFinite(belowFeet) && belowFeet !== Infinity) ||
      !Number.isFinite(clearanceFeet) ||
      clearanceFeet < 0 ||
      (surfaceId !== null && typeof surfaceId !== 'string')
    ) {
      throw new RangeError('Support requires a valid elevation, clearance and optional surface ID');
    }
    return (
      this.getSurfacesAt(x, z)
        .reverse()
        .find(
          (surface) =>
            surface.heightFeet <= belowFeet + 1e-7 &&
            (surfaceId === null || surface.id === surfaceId) &&
            (surface.ceilingFeet === null ||
              surface.ceilingFeet - surface.heightFeet >= clearanceFeet - 1e-7)
        ) ?? null
    );
  }

  isSpaceClear(bounds) {
    if (
      !finitePoint(bounds?.min) ||
      !finitePoint(bounds?.max) ||
      ['x', 'y', 'z'].some((axis) => bounds.min[axis] >= bounds.max[axis])
    ) {
      throw new RangeError('Clearance requires finite, ordered volume bounds');
    }
    if (
      bounds.min.x < 0 ||
      bounds.min.z < 0 ||
      bounds.max.x > this.widthFeet ||
      bounds.max.z > this.depthFeet
    )
      return false;
    if (this.hasCurves) {
      const floorFeet = Math.min(-1000000, bounds.min.y - 5);
      for (const cell of this._solidCellIndexForBounds(bounds, floorFeet).iterateBounds(bounds)) {
        if (
          boundsOverlap(bounds, cell.bounds) &&
          boundsIntersectSolid(bounds, { ...cell.bounds, planes: cell.planes })
        )
          return false;
      }
      return true;
    }
    const axes = this.getPartition(bounds);
    const samples = (cuts, min, max) => {
      const sorted = [min, ...cuts.filter((cut) => cut > min && cut < max), max];
      return sorted.slice(1).map((value, index) => (sorted[index] + value) / 2);
    };
    for (const x of samples(axes.x, bounds.min.x, bounds.max.x)) {
      for (const z of samples(axes.z, bounds.min.z, bounds.max.z)) {
        if (
          this.getSolidSpansAt(x, z).some(
            (span) => span.top > bounds.min.y + 1e-7 && span.bottom < bounds.max.y - 1e-7
          )
        )
          return false;
      }
    }
    return true;
  }

  isSweptSpaceClear(start, end, radius, bottom, top) {
    if (
      !finitePoint(start) ||
      !finitePoint(end) ||
      !Number.isFinite(radius) ||
      radius <= 0 ||
      !Number.isFinite(bottom) ||
      !Number.isFinite(top) ||
      top <= bottom
    )
      throw new RangeError('Swept clearance requires finite endpoints and valid body dimensions');
    const bounds = {
      min: {
        x: Math.min(start.x, end.x) - radius,
        y: bottom + 1e-6,
        z: Math.min(start.z, end.z) - radius,
      },
      max: {
        x: Math.max(start.x, end.x) + radius,
        y: top - 1e-6,
        z: Math.max(start.z, end.z) + radius,
      },
    };
    if (
      bounds.min.x < 0 ||
      bounds.min.z < 0 ||
      bounds.max.x > this.widthFeet ||
      bounds.max.z > this.depthFeet
    )
      return false;
    const index = this._solidCellIndexForBounds(bounds, Math.min(-1000000, bottom - 5));
    for (const cell of index.iterateBounds(bounds)) {
      if (
        boundsOverlap(bounds, cell.bounds) &&
        sweptBodyIntersectsSolid(start, end, radius, bottom + 1e-6, top - 1e-6, {
          ...cell.bounds,
          planes: cell.planes,
        })
      )
        return false;
    }
    return true;
  }

  getSweptGroundClearance(start, end, radius, bottom, top, belowFeet) {
    if (!Number.isFinite(belowFeet) || belowFeet < bottom)
      throw new RangeError('Stepped swept clearance requires a finite support limit');
    if (this.isSweptSpaceClear(start, end, radius, bottom, top)) return { bottom, top };
    const footprint = sweptBodyCell(start, end, radius, bottom - 1, bottom + 1);
    if (!footprint) return null;
    const bounds = {
      min: { ...footprint.bounds.min, y: -Infinity },
      max: { ...footprint.bounds.max, y: Infinity },
    };
    const planes = footprint.planes.filter(({ normal }) => Math.abs(normal.y) < 1e-7);
    let floor = bottom;
    for (const cell of this._solidCellsInBounds(bounds)) {
      if (cell.bounds.max.y <= floor || cell.bounds.min.y > belowFeet) continue;
      let clipped = cell;
      for (const plane of planes) {
        clipped = clipCell(clipped, plane);
        if (!clipped) break;
      }
      if (clipped && clipped.bounds.max.y <= belowFeet + 1e-7)
        floor = Math.max(floor, clipped.bounds.max.y);
    }
    const raisedTop = top + floor - bottom;
    return this.isSweptSpaceClear(start, end, radius, floor, raisedTop)
      ? { bottom: floor, top: raisedTop }
      : null;
  }

  isSweptGroundSpaceClear(start, end, radius, bottom, top, belowFeet) {
    return this.getSweptGroundClearance(start, end, radius, bottom, top, belowFeet) !== null;
  }

  isCurvedSupport(surfaceId) {
    let volume = this._operations.get(surfaceId);
    const carved = !volume && typeof surfaceId === 'string' && surfaceId.endsWith(':floor');
    if (carved) volume = this._operations.get(surfaceId.slice(0, -6));
    if (!volume?.shape) return false;
    if (volume.shape.kind === 'prism') return false;
    if (volume.shape.kind === 'polyhedron') {
      if (carved) return false;
      let curved = polyhedronSupportCurves.get(volume.shape);
      if (curved === undefined) {
        curved = this._cells
          .get(volume.id)
          .faces.some(
            ({ plane: { normal } }) => normal.y > 1e-7 && Math.hypot(normal.x, normal.z) > 1e-7
          );
        polyhedronSupportCurves.set(volume.shape, curved);
      }
      return curved;
    }
    if (volume.shape.kind === 'cylinder' && volume.shape.axis === 'y') return false;
    return !carved || volume.bounds.min.y < volume.shape.center.y - 1e-7;
  }

  isGroundSpaceClear(bounds, belowFeet) {
    if (!Number.isFinite(belowFeet))
      throw new RangeError('Ground clearance requires a finite support limit');
    if (this.isSpaceClear(bounds)) return true;
    // Every permitted step-up still occupies this upper-body band.
    const bodyBandBottom = Math.max(bounds.min.y, belowFeet + 1e-7);
    if (
      bodyBandBottom < bounds.max.y &&
      !this.isSpaceClear({ min: { ...bounds.min, y: bodyBandBottom }, max: bounds.max })
    )
      return false;
    let floor = bounds.min.y;
    const footprint = {
      min: { ...bounds.min, y: -Infinity },
      max: { ...bounds.max, y: Infinity },
    };
    for (const cell of this._solidCellsInBounds(footprint)) {
      if (
        cell.bounds.max.y <= floor ||
        cell.bounds.min.y > belowFeet ||
        !boundsOverlap(cell.bounds, footprint)
      )
        continue;
      // Footprint clipping preserves a box's top; sloped cells still need exact polygon clipping.
      const clipped = isAxisAlignedSolid(cell, 0) ? cell : clipCellToBounds(cell, footprint);
      if (clipped && clipped.bounds.max.y <= belowFeet + 1e-7)
        floor = Math.max(floor, clipped.bounds.max.y);
    }
    // Clear the supporting slope without lowering the required headroom.
    return this.isSpaceClear({
      min: { ...bounds.min, y: floor },
      max: { ...bounds.max, y: bounds.max.y + floor - bounds.min.y },
    });
  }

  getSupportSearchBounds(heightFeet) {
    if (!Number.isFinite(heightFeet))
      throw new RangeError('Support search bounds require a finite height');
    let minX = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxZ = -Infinity;
    for (const volume of this._operations.values()) {
      const height = volume.operation === 'add' ? volume.bounds.max.y : volume.bounds.min.y;
      if (Math.abs(height - heightFeet) > 1e-6) continue;
      minX = Math.min(minX, volume.bounds.min.x);
      minZ = Math.min(minZ, volume.bounds.min.z);
      maxX = Math.max(maxX, volume.bounds.max.x);
      maxZ = Math.max(maxZ, volume.bounds.max.z);
    }
    return minX === Infinity
      ? null
      : {
          min: { x: minX, y: heightFeet, z: minZ },
          max: { x: maxX, y: heightFeet, z: maxZ },
        };
  }

  getPartition(bounds = null) {
    if (bounds !== null) {
      if (
        !['x', 'z'].every(
          (axis) =>
            Number.isFinite(bounds?.min?.[axis]) &&
            Number.isFinite(bounds?.max?.[axis]) &&
            bounds.min[axis] <= bounds.max[axis]
        )
      )
        throw new RangeError('A local terrain partition requires finite ordered footprint bounds');
      const x = new Set([bounds.min.x, bounds.max.x]);
      const z = new Set([bounds.min.z, bounds.max.z]);
      for (let cut = (Math.floor(bounds.min.x / 5) + 1) * 5; cut < bounds.max.x; cut += 5)
        x.add(cut);
      for (let cut = (Math.floor(bounds.min.z / 5) + 1) * 5; cut < bounds.max.z; cut += 5)
        z.add(cut);
      this._volumeIndex ??= new FootprintIndex(this._operations.values());
      for (const volume of this._volumeIndex.inBounds(bounds)) {
        for (const cut of [volume.bounds.min.x, volume.bounds.max.x])
          if (cut > bounds.min.x && cut < bounds.max.x) x.add(cut);
        for (const cut of [volume.bounds.min.z, volume.bounds.max.z])
          if (cut > bounds.min.z && cut < bounds.max.z) z.add(cut);
      }
      return { x: [...x].sort((a, b) => a - b), z: [...z].sort((a, b) => a - b) };
    }
    const x = terrainCuts(this.widthFeet);
    const z = terrainCuts(this.depthFeet);
    for (const { bounds } of this._operations.values()) {
      x.add(bounds.min.x);
      x.add(bounds.max.x);
      z.add(bounds.min.z);
      z.add(bounds.max.z);
    }
    return { x: [...x].sort((a, b) => a - b), z: [...z].sort((a, b) => a - b) };
  }

  get hasVolumes() {
    return this._operations.size > 0;
  }

  get hasCurves() {
    this._hasCurves ??= [...this._operations.values()].some((volume) => volume.shape);
    return this._hasCurves;
  }

  getStructures() {
    return JSON.parse(JSON.stringify([...this._structures.values()]));
  }

  get constructionDetailsSignature() {
    return this._constructionDetailsSignature;
  }

  structureAt(point) {
    if (!finitePoint(point)) throw new TypeError('Structure selection requires a physical point');
    const inset = 0.02;
    for (const volume of [...this._operations.values()].reverse()) {
      if (!volume.structureId || volume.operation !== 'add') continue;
      const { min, max } = volume.bounds;
      if (
        point.x < min.x - inset ||
        point.x > max.x + inset ||
        point.y < min.y - inset ||
        point.y > max.y + inset ||
        point.z < min.z - inset ||
        point.z > max.z + inset
      )
        continue;
      const cell = this._cells.get(volume.id);
      if (
        cell?.planes.every(
          ({ normal, distance }) =>
            normal.x * point.x + normal.y * point.y + normal.z * point.z <= distance + inset
        )
      )
        return JSON.parse(JSON.stringify(this._structures.get(volume.structureId)));
    }
    return null;
  }

  get terrainThicknessFeet() {
    return this._terrainThicknessFeet;
  }

  set terrainThicknessFeet(value) {
    if (value !== null && (!Number.isFinite(value) || value <= 0))
      throw new RangeError('A floor slab requires a positive finite thickness');
    if (this._terrainThicknessFeet === value) return;
    this._terrainThicknessFeet = value;
    this.invalidate();
  }

  get revision() {
    return this._revision;
  }

  invalidate() {
    this._revision++;
    this._solidCells = null;
    this._collisionCells = null;
    this._localSolidCells = null;
    this._navigationPoints = null;
    this._volumeIndex = null;
    this._solidCellIndexes = new Map();
    this._hasCurves = null;
  }

  _solidCellsInBounds(bounds, floorFeet = -1000000) {
    return this._solidCellIndexForBounds(bounds, floorFeet).inBounds(bounds);
  }

  _solidCellIndexForBounds(bounds, floorFeet = -1000000) {
    if (floorFeet === -1000000 && this._collisionCells) {
      return this._solidCellIndexInHeightBand(this._collisionCells, bounds, this._solidCellIndexes);
    }
    let local = this._localSolidCells;
    if (
      !local ||
      local.floorFeet !== floorFeet ||
      bounds.min.x < local.bounds.min.x ||
      bounds.min.z < local.bounds.min.z ||
      bounds.max.x > local.bounds.max.x ||
      bounds.max.z > local.bounds.max.z
    ) {
      const previous = local?.floorFeet === floorFeet ? local.bounds : null;
      const regionSizeFeet = 20;
      const region = {
        min: {
          x: Math.min(
            Math.floor(bounds.min.x / regionSizeFeet) * regionSizeFeet,
            previous?.min.x ?? Infinity
          ),
          y: -Infinity,
          z: Math.min(
            Math.floor(bounds.min.z / regionSizeFeet) * regionSizeFeet,
            previous?.min.z ?? Infinity
          ),
        },
        max: {
          x: Math.max(
            (Math.floor(bounds.max.x / regionSizeFeet) + 1) * regionSizeFeet,
            previous?.max.x ?? -Infinity
          ),
          y: Infinity,
          z: Math.max(
            (Math.floor(bounds.max.z / regionSizeFeet) + 1) * regionSizeFeet,
            previous?.max.z ?? -Infinity
          ),
        },
      };
      const cells = this._buildSolidCells({
        floorFeet,
        bounds: region,
        disjointAdditions: false,
      });
      local = this._localSolidCells = {
        bounds: region,
        floorFeet,
        cells,
        indexes: new Map(),
      };
    }
    return this._solidCellIndexInHeightBand(local.cells, bounds, local.indexes);
  }

  _solidCellIndexInHeightBand(cells, bounds, indexes) {
    const bottom = Math.floor(bounds.min.y * 2) / 2;
    const top = Math.ceil(bounds.max.y * 2) / 2;
    const key = `${bottom}:${top}`;
    let index = indexes.get(key);
    if (!index) {
      index = new FootprintIndex(
        cells.filter((cell) => cell.bounds.max.y > bottom && cell.bounds.min.y < top)
      );
      indexes.set(key, index);
      if (indexes.size > 8) indexes.delete(indexes.keys().next().value);
    }
    return index;
  }

  getNavigationPoints() {
    if (!this._navigationPoints) {
      const points = [];
      for (const volume of this._operations.values()) {
        if (volume.operation !== 'add' || volume.layerId !== 'stairs') continue;
        const landing =
          volume.shape?.kind === 'prism' && volume.materialRole === 'paving'
            ? volume.shape.points
            : null;
        if (volume.shape && !landing) continue;
        const centre = (axis) =>
          landing
            ? landing.reduce((sum, point) => sum + point[axis], 0) / landing.length
            : (volume.bounds.min[axis] + volume.bounds.max[axis]) / 2;
        const x = centre('x');
        const z = centre('z');
        const support = this.findSupport(x, z, { belowFeet: volume.bounds.max.y + 1e-6 });
        if (support && Math.abs(support.heightFeet - volume.bounds.max.y) < 1e-6)
          points.push({ x, y: support.heightFeet, z, ...(landing ? { clearance: true } : {}) });
      }
      const structures = [...this._structures.values()];
      const nativeLayouts = structures.some(isHearthfoldCityWall)
        ? hearthfoldWallRunLayouts(structures)
        : null;
      for (const spec of structures) {
        const c = Math.cos(spec.angleRadians),
          s = Math.sin(spec.angleRadians);
        const transform = (p) => ({
          x: spec.xFeet + p.x * c - p.z * s,
          y: spec.baseFeet + p.y,
          z: spec.zFeet + p.x * s + p.z * c,
          ...(isHearthfoldCityWall(spec) ? { distanceCost: true } : {}),
        });
        for (const point of getHearthfoldVillageSupport(spec)?.navigationPointsFeet ?? [])
          points.push({ ...transform(point), clearance: true });
        points.push(
          ...gatehouseRoofNavigationPoints(spec).map((point) => ({
            ...point,
            clearance: true,
            distanceCost: true,
          }))
        );
        if (isHearthfoldCityWall(spec))
          points.push(...hearthfoldCityWallNavigationPoints(spec, structures, nativeLayouts));
        if (spec.kind !== 'wall' || !spec.wallStairs) continue;
        const layout = wallStairLayout(spec);
        const path = [layout.entry, ...layout.path];
        points.push(transform(path[0]));
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1],
            b = path[i],
            count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 5));
          for (let sample = 1; sample <= count; sample++) {
            const ratio = sample / count;
            points.push(
              transform({
                x: a.x + (b.x - a.x) * ratio,
                y: a.y + (b.y - a.y) * ratio,
                z: a.z + (b.z - a.z) * ratio,
              })
            );
          }
        }
      }
      this._navigationPoints = points;
    }
    return this._navigationPoints.map((point) => ({ ...point }));
  }

  shareSolidCells(checkpoint) {
    if (
      this.widthFeet !== checkpoint.widthFeet ||
      this.depthFeet !== checkpoint.depthFeet ||
      this.terrainThicknessFeet !== checkpoint.terrainThicknessFeet ||
      !sameJsonValue([...this._operations.values()], [...checkpoint._operations.values()])
    )
      return;
    const { x, z } = terrainAxes(this);
    for (let i = 1; i < x.length; i++)
      for (let j = 1; j < z.length; j++) {
        const u = (x[i - 1] + x[i]) / 2;
        const v = (z[j - 1] + z[j]) / 2;
        if (this._getTerrainHeightFeet(u, v) !== checkpoint._getTerrainHeightFeet(u, v)) return;
      }
    // Only share an already frozen default partition. A deferred read of the
    // engine's live heights could otherwise see the next map instead.
    this._solidCells = checkpoint.getSolidCells();
    this._solidCellIndex = null;
  }

  getSolidCells({ partition = null, floorFeet = -1000000 } = {}) {
    if (!Number.isFinite(floorFeet)) throw new RangeError('The geometry floor must be finite');
    if (
      partition &&
      ['x', 'z'].some((axis) => {
        const cuts = partition[axis];
        const extent = axis === 'x' ? this.widthFeet : this.depthFeet;
        return (
          !Array.isArray(cuts) ||
          cuts.length < 2 ||
          cuts[0] !== 0 ||
          cuts.at(-1) !== extent ||
          cuts.some((value, i) => !Number.isFinite(value) || (i > 0 && value <= cuts[i - 1])) ||
          [...terrainCuts(extent)].some(
            (value) => !cuts.some((cut) => Math.abs(cut - value) < 1e-7)
          )
        );
      })
    )
      throw new RangeError('A geometry partition must refine the board terrain columns');
    if (!partition && floorFeet === -1000000 && this._solidCells) return this._solidCells;
    const cells = this._buildSolidCells({ partition, floorFeet });
    if (!partition && floorFeet === -1000000) {
      this._solidCells = cells;
    }
    return cells;
  }

  // Collision cells may overlap; their union matches the rendered solids.
  getCollisionCells({ floorFeet = -1000000 } = {}) {
    if (!Number.isFinite(floorFeet)) throw new RangeError('The geometry floor must be finite');
    if (floorFeet === -1000000 && this._collisionCells) return this._collisionCells;
    const cells = this._buildSolidCells({ floorFeet, disjointAdditions: false });
    if (floorFeet === -1000000) this._collisionCells = cells;
    return cells;
  }

  _buildSolidCells({
    partition = null,
    floorFeet = -1000000,
    bounds = null,
    disjointAdditions = true,
  } = {}) {
    const axes = partition || terrainAxes(this);
    let cells = [];
    if (this.includeTerrain)
      for (let i = 1; i < axes.x.length; i++)
        for (let j = 1; j < axes.z.length; j++) {
          if (
            bounds &&
            (axes.x[i] < bounds.min.x ||
              axes.x[i - 1] > bounds.max.x ||
              axes.z[j] < bounds.min.z ||
              axes.z[j - 1] > bounds.max.z)
          )
            continue;
          const height = this._getTerrainHeightFeet(
            (axes.x[i - 1] + axes.x[i]) / 2,
            (axes.z[j - 1] + axes.z[j]) / 2
          );
          if (!Number.isFinite(height)) throw new Error('The terrain support height is invalid');
          const bottom =
            this.terrainThicknessFeet === null
              ? Math.min(floorFeet, height - 5)
              : height - this.terrainThicknessFeet;
          const cell = createBoxCell(
            {
              min: {
                x: axes.x[i - 1],
                y: bottom,
                z: axes.z[j - 1],
              },
              max: { x: axes.x[i], y: height, z: axes.z[j] },
            },
            {
              id: 'terrain',
              layerId: 'ground',
              ...(this.terrainThicknessFeet === null ? { unboundedBottomFeet: bottom } : {}),
            }
          );
          if (cell && (!bounds || boundsOverlap(cell.bounds, bounds))) cells.push(cell);
        }
    for (const volume of this._operations.values()) {
      let cell = this._cells.get(volume.id);
      if (volume.throughTerrain) {
        let bottom = Math.min(floorFeet, volume.bounds.min.y);
        for (const solid of cells) bottom = Math.min(bottom, solid.bounds.min.y);
        cell = volumeCell({
          ...volume,
          bounds: {
            min: { ...volume.bounds.min, y: bottom },
            max: volume.bounds.max,
          },
        });
      }
      if (!cell || (bounds && !boundsOverlap(cell.bounds, bounds))) continue;
      // The collision union tolerates overlaps; rendering needs disjoint faces.
      if (disjointAdditions || volume.operation !== 'add') {
        const remaining = [];
        for (const solid of cells) {
          if (boundsOverlap(solid.bounds, cell.bounds))
            remaining.push(...subtractCell(solid, cell));
          else remaining.push(solid);
        }
        cells = remaining;
      }
      if (volume.operation === 'add') cells.push(cell);
      if (cells.length > 50000)
        throw new RangeError('The constructed geometry has too many solid fragments');
    }
    freezeCells(cells);
    return cells;
  }

  getVolume(id) {
    const volume = this._operations.get(id);
    return volume ? volumeSnapshot(volume) : null;
  }

  cloneQuery() {
    const geometry = new TerrainGeometry({
      widthFeet: this.widthFeet,
      depthFeet: this.depthFeet,
      getTerrainHeightFeet: this._getTerrainHeightFeet,
      terrainThicknessFeet: this.terrainThicknessFeet,
      difficultTerrain: this.difficultTerrain,
    });
    geometry.load(this.save());
    // Query forks retain immutable checkpoint heights and cells, but not editable operations.
    geometry._solidCells = this._solidCells;
    geometry._collisionCells = this._collisionCells;
    geometry._revision = this._revision;
    return geometry;
  }

  save() {
    return {
      version: [...this._operations.values()].some((volume) => volume.throughTerrain)
        ? 4
        : this._structures.size
          ? 3
          : this.hasCurves
            ? 2
            : 1,
      ...(this._structures.size ? { structures: this.getStructures() } : {}),
      volumes: [...this._operations.values()].map(volumeSnapshot),
    };
  }

  load(snapshot) {
    if (
      ![1, 2, 3, 4].includes(snapshot?.version) ||
      !Array.isArray(snapshot.volumes) ||
      snapshot.volumes.length > 2000
    ) {
      throw new Error('Unsupported or invalid map-geometry snapshot');
    }
    const restored = new TerrainGeometry({
      widthFeet: this.widthFeet,
      depthFeet: this.depthFeet,
      getTerrainHeightFeet: this._getTerrainHeightFeet,
      terrainThicknessFeet: this.terrainThicknessFeet,
      includeTerrain: this.includeTerrain,
    });
    if (snapshot.structures !== undefined) {
      if (
        ![3, 4].includes(snapshot.version) ||
        !Array.isArray(snapshot.structures) ||
        snapshot.structures.length > 256
      )
        throw new Error('Unsupported or invalid saved construction records');
      for (const saved of snapshot.structures) {
        const spec = createStructure(saved, { legacy: true });
        if (restored._structures.has(spec.id))
          throw new Error('Saved structure IDs must be unique');
        restored._structures.set(spec.id, spec);
      }
    }
    for (const volume of snapshot.volumes) {
      if (!volume || !['add', 'subtract'].includes(volume.operation)) {
        throw new Error('Saved map volumes require an Add or Subtract operation');
      }
      if (snapshot.version === 1 && volume.shape !== undefined)
        throw new Error('Curved volumes require a version-2 geometry snapshot');
      if (snapshot.version !== 4 && volume.throughTerrain !== undefined)
        throw new Error('Through-terrain openings require a version-4 geometry snapshot');
      restored._addOperation(volume, volume.operation);
    }
    for (const spec of restored._structures.values())
      if (
        ![...restored._operations.values()].some(
          (volume) => volume.structureId === spec.id && volume.operation === 'add'
        )
      )
        throw new Error('Every saved structure must own physical geometry');
    this._operations = restored._operations;
    this._cells = restored._cells;
    this._structures = restored._structures;
    this._constructionDetailsSignature = JSON.stringify(
      [...this._structures.values()].filter((spec) => spec.appearance)
    );
    this.invalidate();
  }

  get movementTerrain() {
    return this._movementTerrain;
  }

  get difficultTerrain() {
    return this._movementTerrain.cells;
  }

  setDifficultTerrain(cells) {
    const next = createDifficultTerrainContext({
      widthFeet: this.widthFeet,
      depthFeet: this.depthFeet,
      cells,
    });
    if (JSON.stringify(next.cells) === JSON.stringify(this.difficultTerrain)) return false;
    this._movementTerrain = next;
    this.invalidate();
    return true;
  }

  _validatePosition(x, z) {
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(z) ||
      x < 0 ||
      z < 0 ||
      x >= this.widthFeet ||
      z >= this.depthFeet
    ) {
      throw new RangeError('The geometry query is outside the board');
    }
  }
}
