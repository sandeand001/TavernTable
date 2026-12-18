import { CAVERN_FLOOR_MAX_LEVEL } from '../../terrain/generation/CavernInteriors.js';
import { SHAPED_CAVERN_NATURAL_WALL_VERSION } from '../../terrain/generation/CavernInteriors.js';
import { interiorAreaContains } from '../../campaigns/InteriorAreaShape.js';
import {
  getHearthfoldAsset,
  HEARTHFOLD_CHAPEL_KIT,
  HEARTHFOLD_INTERIOR_WINDOWS,
  HEARTHFOLD_WALL_MOUNTED_FURNISHINGS,
} from '../../config/assets/HearthfoldAssets.js';
import { segmentIntersectsSolid } from '../../terrain/ConvexGeometry.js';
import { hearthfoldCaveWallCoverage, isHearthfoldCaveWallTile } from './HearthfoldCaveWalls.js';

const FLOOR_SAMPLES = [
  [0.02, 0.02],
  [0.98, 0.02],
  [0.5, 0.5],
  [0.02, 0.98],
  [0.98, 0.98],
];
const EPSILON = 1e-8;
const TOP_DOWN_DIRECTION_Y = -Math.sin((80 * Math.PI) / 180);
const CASTLE_WALL =
  /:(?:wall:\d+(?::(?:header|sill|glazing|casement-(?:header|left|right|blind|lining-(?:sill|head|left|right))))?|hall:window:\d+:(?:surround|pane))$/;
const CASTLE_PIER = /:pier:[^:]+:[^:]+$/;
const CASTLE_LIVERY = /:livery:\d+(?::gilt)?$/;
const CASTLE_WALL_ART =
  /^HF_(?:Cas_(?:Heraldic_Crest_Wall|Tapestry_)|Int_(?:Coat_Pegs_|Lantern_Wall_Bracket_)|Fur_(?:Sconce_Wall_|Rack_Utensils_))/;

function segmentIntersectsBounds(segment, bounds) {
  let first = 0;
  let last = 1;
  for (const [index, axis] of ['x', 'y', 'z'].entries()) {
    const origin = segment[index];
    const delta = segment[index + 3] - origin;
    if (Math.abs(delta) <= EPSILON) {
      if (origin < bounds.min[axis] || origin > bounds.max[axis]) return false;
      continue;
    }
    const a = (bounds.min[axis] - origin) / delta;
    const b = (bounds.max[axis] - origin) / delta;
    first = Math.max(first, Math.min(a, b));
    last = Math.min(last, Math.max(a, b));
    if (first > last) return false;
  }
  return first < 1 - EPSILON && last > EPSILON;
}

export function castleRoomBoundaryWalls({ geometry, cols, rows, tileWorldSize }) {
  const cells = new Uint8Array(cols * rows);
  const tops = new Float64Array(cells.length);
  const wallSolids = Array.from({ length: cells.length }, () => []);
  const floorSamples = new Uint8Array(cells.length);
  const wallIds = new Set();
  const walls = [];
  for (const { id, bounds, planes } of geometry.getSolidCells()) {
    const wall = CASTLE_WALL.test(id);
    if (!wall && !CASTLE_PIER.test(id)) continue;
    wallIds.add(id);
    const solid = { ...bounds, planes };
    if (wall) walls.push(bounds);
    const { min, max } = bounds;
    for (let z = Math.max(0, Math.floor(min.z / 5)); z < Math.min(rows, Math.ceil(max.z / 5)); z++)
      for (
        let x = Math.max(0, Math.floor(min.x / 5));
        x < Math.min(cols, Math.ceil(max.x / 5));
        x++
      ) {
        const index = z * cols + x;
        cells[index] = 1;
        tops[index] = Math.max(tops[index], (max.y * tileWorldSize) / 5);
        wallSolids[index].push(solid);
      }
  }
  if (!wallIds.size) return null;
  for (let z = 0; z < rows; z++)
    for (let x = 0; x < cols; x++)
      for (const [sample, [dx, dz]] of FLOOR_SAMPLES.entries()) {
        const spans = geometry.getSolidSpansAt((x + dx) * 5, (z + dz) * 5);
        if (
          spans.some(({ id, top }) => id.endsWith(':floor') && Math.abs(top) < EPSILON) &&
          !spans.some(
            ({ id, bottom, top }) => wallIds.has(id) && bottom <= EPSILON && top > EPSILON
          )
        )
          floorSamples[z * cols + x] |= 1 << sample;
      }

  // The actual wall may be in the next cell, rather than at the padded grid edge.
  const mountCell = (x, z) => {
    let bestDistance = 1;
    let cell = -1;
    for (const { min, max } of walls) {
      const px = Math.max(min.x, Math.min(max.x, x));
      const pz = Math.max(min.z, Math.min(max.z, z));
      const distance = Math.hypot(px - x, pz - z);
      if (distance >= bestDistance) continue;
      const gx = Math.floor(Math.max(min.x + EPSILON, Math.min(max.x - EPSILON, px)) / 5);
      const gz = Math.floor(Math.max(min.z + EPSILON, Math.min(max.z - EPSILON, pz)) / 5);
      if (gx < 0 || gx >= cols || gz < 0 || gz >= rows || !cells[gz * cols + gx]) continue;
      bestDistance = distance;
      cell = gz * cols + gx;
    }
    return cell;
  };
  const mountedVolumes = new Map();
  for (const { id, bounds } of geometry.save().volumes) {
    if (!CASTLE_LIVERY.test(id)) continue;
    const { min, max } = bounds;
    const cell = mountCell((min.x + max.x) / 2, (min.z + max.z) / 2);
    if (cell >= 0) mountedVolumes.set(id, cell);
  }
  return {
    cells,
    tops,
    wallSolids,
    floorSamples,
    mountCell,
    mountedVolumes,
    includesSpan: (span) => wallIds.has(span?.id) || mountedVolumes.has(span?.id),
  };
}

export function dungeonBoundaryWalls({
  geometry,
  cols,
  rows,
  tileWorldSize,
  plannedInterior = false,
  cavernRelief = null,
  exteriorCavern = null,
}) {
  const cells = new Uint8Array(cols * rows);
  const tops = new Float64Array(cols * rows);
  const volumeIds = new Set();
  const structureIds = new Set();
  const lintels = new Map();
  const plannedLintels = new Map();
  const terrainCells = cavernRelief ? new Uint8Array(cols * rows) : null;
  if (
    cavernRelief &&
    (typeof cavernRelief.getHeight !== 'function' ||
      !Number.isFinite(cavernRelief.elevationUnit) ||
      cavernRelief.elevationUnit <= 0)
  )
    throw new Error('Natural cavern cutaways require valid terrain heights and scale');
  const width = cols * 5;
  const depth = rows * 5;
  const volumes = geometry.save().volumes;
  const volumesById = new Map(volumes.map((volume) => [volume.id, volume]));
  for (const volume of volumes) {
    const shaped = plannedInterior && /:shape:wall$/.test(volume.id);
    const planned = shaped || (plannedInterior && /:wall:(north|east|south|west)$/.test(volume.id));
    if (
      volume.operation !== 'add' ||
      (volume.source !== undefined && volume.source !== 'generated') ||
      (planned && volume.source !== 'generated') ||
      (!planned && !/^generated-dungeon-\d+-\d+-wall$/.test(volume.id))
    )
      continue;
    const id = planned ? volume.id : volume.id.slice(0, -'-wall'.length);
    const openings = planned
      ? volumes.filter(
          (entry) =>
            entry.operation === 'subtract' &&
            entry.source === 'generated' &&
            entry.id.startsWith(
              `${volume.id.replace(/:(?:wall:(?:north|east|south|west)|shape:wall)$/, '')}:opening:`
            ) &&
            ['x', 'z'].every(
              (axis) =>
                entry.bounds.min[axis] < volume.bounds.max[axis] - EPSILON &&
                entry.bounds.max[axis] > volume.bounds.min[axis] + EPSILON
            )
        )
      : [volumesById.get(`${id}-door`)].filter(Boolean);
    for (const opening of openings)
      if (
        opening.operation === 'subtract' &&
        opening.bounds.max.y < volume.bounds.max.y - EPSILON
      ) {
        const lintel = {
          bounds: opening.bounds,
          bottom: opening.bounds.max.y,
          top: volume.bounds.max.y,
        };
        lintels.set(planned ? `${id}:${opening.id}` : id, lintel);
        if (planned) {
          if (!plannedLintels.has(id)) plannedLintels.set(id, []);
          plannedLintels.get(id).push(lintel);
        }
      }
    const { min, max } = volume.bounds;
    if (shaped) {
      volumeIds.add(volume.id);
      for (let z = 0; z < rows; z++)
        for (let x = 0; x < cols; x++) {
          const wall = FLOOR_SAMPLES.some(([dx, dz]) =>
            geometry
              .getSolidSpansAt((x + dx) * 5, (z + dz) * 5)
              .some((span) => span.id === volume.id && span.top > min.y + EPSILON)
          );
          if (!wall) continue;
          const index = z * cols + x;
          cells[index] = 1;
          tops[index] = Math.max(tops[index], (max.y * tileWorldSize) / 5);
        }
      continue;
    }
    const vertical = (min.x <= EPSILON || max.x >= width - EPSILON) && max.x - min.x <= 3;
    const horizontal = (min.z <= EPSILON || max.z >= depth - EPSILON) && max.z - min.z <= 3;
    if (!vertical && !horizontal) continue;
    volumeIds.add(volume.id);
    if (volume.structureId || !planned)
      structureIds.add(volume.structureId || volume.id.slice(0, -'-wall'.length));
    const firstX = Math.max(0, Math.floor((min.x + EPSILON) / 5));
    const lastX = Math.min(cols - 1, Math.floor((max.x - EPSILON) / 5));
    const firstZ = Math.max(0, Math.floor((min.z + EPSILON) / 5));
    const lastZ = Math.min(rows - 1, Math.floor((max.z - EPSILON) / 5));
    for (let z = firstZ; z <= lastZ; z++)
      for (let x = firstX; x <= lastX; x++) {
        const index = z * cols + x;
        const top = (max.y * tileWorldSize) / 5;
        tops[index] = cells[index] ? Math.max(tops[index], top) : top;
        cells[index] = 1;
      }
  }
  if (cavernRelief)
    for (let z = 0; z < rows; z++)
      for (let x = 0; x < cols; x++) {
        const height = cavernRelief.getHeight(x, z);
        if (!Number.isFinite(height)) throw new Error('A cavern ridge height is invalid');
        if (height <= CAVERN_FLOOR_MAX_LEVEL) continue;
        const index = z * cols + x;
        terrainCells[index] = 1;
        cells[index] = 1;
        tops[index] = Math.max(tops[index], height * cavernRelief.elevationUnit);
      }
  if (plannedInterior && exteriorCavern?.kind === 'grid') {
    volumeIds.add('exterior:wall');
    for (const cell of exteriorCavern.cells) {
      const x = Math.max(0, Math.min(cols - 1, cell.gridX));
      const z = Math.max(0, Math.min(rows - 1, cell.gridZ));
      const index = z * cols + x;
      cells[index] = 1;
      tops[index] = Math.max(tops[index], (cell.bounds.max.y * tileWorldSize) / 5);
    }
  } else if (
    plannedInterior &&
    exteriorCavern?.version >= SHAPED_CAVERN_NATURAL_WALL_VERSION &&
    exteriorCavern.shape
  ) {
    const area = { widthFeet: width, depthFeet: depth, shape: exteriorCavern.shape };
    const wallTop = Math.max(
      ...exteriorCavern.geometry
        .save()
        .volumes.filter((volume) => volume.operation === 'add' && volume.materialRole === 'rock')
        .map((volume) => (volume.bounds.max.y * tileWorldSize) / 5)
    );
    const inside = (x, z) =>
      x >= 0 &&
      z >= 0 &&
      x < cols &&
      z < rows &&
      interiorAreaContains(area, (x + 0.5) * 5, (z + 0.5) * 5);
    for (let z = 0; z < rows; z++)
      for (let x = 0; x < cols; x++) {
        if (
          inside(x, z) &&
          [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ].every(([dx, dz]) => inside(x + dx, z + dz))
        )
          continue;
        const index = z * cols + x;
        cells[index] = 1;
        tops[index] = Math.max(tops[index], wallTop);
      }
  }
  if (!volumeIds.size && !lintels.size) return null;
  return {
    cells,
    tops,
    terrainCells,
    structureIds,
    lintels,
    includesSpan: (span) =>
      !!span &&
      (volumeIds.has(span.id) ||
        structureIds.has(span.structureId) ||
        (!!terrainCells && span.id === 'terrain')),
    lintelBoundsFor(span, polygon) {
      const id = span?.structureId || span?.id?.replace(/-wall$/, '');
      const bottom = span?.bounds?.min.y ?? span?.bottom;
      const candidates = plannedLintels.get(id) || [lintels.get(id)].filter(Boolean);
      return (
        candidates.find(
          (lintel) =>
            Number.isFinite(bottom) &&
            bottom >= lintel.bottom - EPSILON &&
            (!polygon ||
              ['x', 'z'].every((axis) => {
                const coordinate = axis === 'x' ? 0 : 2;
                const values = polygon.map((point) =>
                  Array.isArray(point) ? point[coordinate] : point[axis]
                );
                return (
                  Math.max(...values) >= lintel.bounds.min[axis] - EPSILON &&
                  Math.min(...values) <= lintel.bounds.max[axis] + EPSILON
                );
              }))
        )?.bounds ?? null
      );
    },
  };
}

export class BoundaryWallCutaway {
  constructor({ cols, rows, getHeight, tileWorldSize, elevationUnit, three, boundary = null }) {
    if (
      !Number.isInteger(cols) ||
      !Number.isInteger(rows) ||
      cols <= 0 ||
      rows <= 0 ||
      typeof getHeight !== 'function' ||
      !(tileWorldSize > 0) ||
      !(elevationUnit > 0) ||
      !three
    )
      throw new Error('A boundary cutaway requires a valid terrain grid and scale');
    this.cols = cols;
    this.rows = rows;
    this.tile = tileWorldSize;
    this.elevationUnit = elevationUnit;
    this.three = three;
    this.heights = new Float64Array(cols * rows);
    this.wallCells = new Uint8Array(cols * rows);
    this.wallTops = new Float64Array(cols * rows);
    this.floors = [];
    const queue = [];
    if (
      boundary &&
      (boundary.cells?.length !== cols * rows ||
        boundary.tops?.length !== cols * rows ||
        typeof boundary.includesSpan !== 'function')
    )
      throw new Error('The boundary wall provenance is invalid');
    this.includesSpan = boundary ? boundary.includesSpan : (span) => !span || span.id === 'terrain';
    this.terrainCells = boundary?.terrainCells ?? null;
    this.lintels = boundary?.lintels ?? new Map();
    this.wallSolids = boundary?.wallSolids ?? null;
    this.floorSamples = boundary?.floorSamples ?? null;
    this.mountCell = boundary?.mountCell ?? null;
    this.mountedVolumes = boundary?.mountedVolumes ?? null;
    this.stopAtFloor = boundary
      ? (index) => !this.wallCells[index] && (!this.floorSamples || this.floorSamples[index] !== 0)
      : (index) => this.heights[index] <= CAVERN_FLOOR_MAX_LEVEL;
    for (let z = 0; z < rows; z++)
      for (let x = 0; x < cols; x++) {
        const index = z * cols + x;
        const height = getHeight(x, z);
        if (!Number.isFinite(height)) throw new Error('A boundary terrain height is invalid');
        this.heights[index] = height;
        this.wallTops[index] = boundary ? boundary.tops[index] : height * elevationUnit;
        if (boundary) {
          this.wallCells[index] = boundary.cells[index];
          if (!this.floorSamples || this.floorSamples[index]) this.floors.push(index);
        } else if (height <= CAVERN_FLOOR_MAX_LEVEL) this.floors.push(index);
        else if (x === 0 || z === 0 || x === cols - 1 || z === rows - 1) {
          this.wallCells[index] = 1;
          queue.push(index);
        }
      }
    for (let head = 0; !boundary && head < queue.length; head++) {
      const index = queue[head];
      const x = index % cols;
      const z = Math.floor(index / cols);
      for (const [nx, nz] of [
        [x - 1, z],
        [x + 1, z],
        [x, z - 1],
        [x, z + 1],
      ]) {
        if (nx < 0 || nz < 0 || nx >= cols || nz >= rows) continue;
        const neighbor = nz * cols + nx;
        if (this.wallCells[neighbor] || this.heights[neighbor] <= CAVERN_FLOOR_MAX_LEVEL) continue;
        this.wallCells[neighbor] = 1;
        queue.push(neighbor);
      }
    }
    if (boundary && !this.wallCells.some((value) => value)) this.floors.length = 0;
    this.hidden = new Uint8Array(cols * rows);
    this.nextHidden = new Uint8Array(cols * rows);
    this.floorRays = [];
    this.raycaster = new three.Raycaster();
    this.screen = new three.Vector2();
    this.floorPoint = new three.Vector3();
    this.worldPoint = new three.Vector3();
    this.projected = new three.Vector3();
    this.origin = new three.Vector3();
    this.cameraPlane = new three.Vector3();
    this.cameraDirection = new three.Vector3();
    this.localCameraDirection = new three.Vector3();
    this.wallRayStart = new three.Vector3();
    this.wallRayEnd = new three.Vector3();
    this.inverseWorld = new three.Matrix4();
    this.wallModels = [];
    this.collectFloorRays = false;
    this.hideLintels = false;
    this.lastFacing = null;
    this.lastMatrices = null;
  }

  boundaryCell(x, z, span = null) {
    if (!this.includesSpan(span) || x < 0 || z < 0 || x >= this.cols || z >= this.rows) return 0;
    const mount = this.mountedVolumes?.get(span?.id);
    if (mount !== undefined) return mount + 1;
    const index = z * this.cols + x;
    if (span?.id === 'terrain' && this.terrainCells && !this.terrainCells[index]) return 0;
    return this.wallCells[index] ? index + 1 : 0;
  }

  attach(mesh) {
    const geometry = mesh.geometry;
    const positions = geometry.getAttribute('position');
    const cells = geometry.getAttribute('boundaryWallCell');
    const lintels = geometry.getAttribute('dungeonLintel');
    if (!positions || !cells || cells.count !== positions.count)
      throw new Error('The boundary geometry is missing its wall provenance');
    if (lintels && lintels.count !== positions.count)
      throw new Error('The Dungeon geometry has invalid doorway provenance');
    const original = geometry.getIndex();
    this.indices = original
      ? Uint32Array.from(original.array)
      : Uint32Array.from({ length: positions.count }, (_, index) => index);
    if (this.indices.length % 3 || geometry.groups.length)
      throw new Error('The boundary geometry has an unsupported draw layout');
    this.triangleCells = new Uint32Array(this.indices.length / 3);
    this.triangleLintels = new Uint8Array(this.indices.length / 3);
    for (let offset = 0; offset < this.indices.length; offset += 3) {
      this.triangleCells[offset / 3] = cells.getX(this.indices[offset]);
      if (lintels) this.triangleLintels[offset / 3] = lintels.getX(this.indices[offset]) ? 1 : 0;
    }
    geometry.deleteAttribute('boundaryWallCell');
    geometry.deleteAttribute('dungeonLintel');
    const index = new this.three.BufferAttribute(Uint32Array.from(this.indices), 1);
    index.setUsage(this.three.DynamicDrawUsage);
    geometry.setIndex(index);
    this.mesh = mesh;
  }

  attachWallModels(group, structureIds) {
    if (!group || (!structureIds?.size && !this.lintels.size)) return;
    this.mesh.updateWorldMatrix(true, false);
    group.updateWorldMatrix(true, true);
    const inverse = new this.three.Matrix4().copy(this.mesh.matrixWorld).invert();
    const matrix = new this.three.Matrix4();
    const cellsFor = (bounds, id) => {
      const exterior = /^exterior:wall:(?:north|east|south|west):(\d+):(\d+)$/.exec(id || '');
      if (exterior) {
        const x = Number(exterior[1]);
        const z = Number(exterior[2]);
        const index = z * this.cols + x;
        return x < this.cols && z < this.rows && this.wallCells[index] ? [index] : [];
      }
      const cells = [];
      const firstX = Math.max(0, Math.floor(bounds.min.x / this.tile));
      const lastX = Math.min(this.cols - 1, Math.floor(bounds.max.x / this.tile));
      const firstZ = Math.max(0, Math.floor(bounds.min.z / this.tile));
      const lastZ = Math.min(this.rows - 1, Math.floor(bounds.max.z / this.tile));
      for (let z = firstZ; z <= lastZ; z++)
        for (let x = firstX; x <= lastX; x++) {
          const index = z * this.cols + x;
          if (this.wallCells[index]) cells.push(index);
        }
      return cells;
    };
    const isLintel = (id, bounds) => {
      const lintel = this.lintels.get(id);
      if (!lintel) return false;
      const scale = this.tile / 5;
      const tolerance = Math.max(1e-6, this.tile * 1e-5);
      return (
        bounds.min.y >= lintel.bottom * scale - tolerance &&
        bounds.max.y > lintel.bottom * scale + tolerance &&
        bounds.min.x < lintel.bounds.max.x * scale - tolerance &&
        bounds.max.x > lintel.bounds.min.x * scale + tolerance &&
        bounds.min.z < lintel.bounds.max.z * scale - tolerance &&
        bounds.max.z > lintel.bounds.min.z * scale + tolerance
      );
    };
    group.traverseVisible((object) => {
      if (!object.isMesh) return;
      const ids = object.isInstancedMesh ? object.userData.structureIds : null;
      const id = object.userData.structureId || object.parent?.userData.structureId;
      if (
        object.isInstancedMesh
          ? !ids?.some((entry) => structureIds?.has(entry) || this.lintels.has(entry))
          : !structureIds?.has(id) && !this.lintels.has(id)
      )
        return;
      const geometry = object.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (!geometry.boundingBox || geometry.boundingBox.isEmpty())
        throw new Error('A boundary wall model has no measurable geometry');
      if (object.isInstancedMesh) {
        const instances = [];
        for (let index = 0; index < object.count; index++) {
          if (!structureIds?.has(ids[index]) && !this.lintels.has(ids[index])) continue;
          object.getMatrixAt(index, matrix);
          matrix.premultiply(object.matrixWorld).premultiply(inverse);
          const bounds = geometry.boundingBox.clone().applyMatrix4(matrix);
          const cells = structureIds?.has(ids[index]) ? cellsFor(bounds, ids[index]) : [];
          const lintel = isLintel(ids[index], bounds);
          if (cells.length || lintel) instances.push({ index, cells, lintel });
        }
        if (instances.length)
          this.wallModels.push({
            object,
            instances,
            original: Float32Array.from(object.instanceMatrix.array),
          });
      } else {
        matrix.copy(inverse).multiply(object.matrixWorld);
        const bounds = geometry.boundingBox.clone().applyMatrix4(matrix);
        const cells = structureIds?.has(id) ? cellsFor(bounds, id) : [];
        const lintel = isLintel(id, bounds);
        if (cells.length || lintel)
          this.wallModels.push({ object, cells, lintel, visible: object.visible });
      }
    });
  }

  attachSceneryWallModels(pool) {
    if (!this.mesh || !pool?._groups || !pool?._metadata) return;
    this.mesh.updateWorldMatrix(true, false);
    this.inverseWorld.copy(this.mesh.matrixWorld).invert();
    const transform = new this.three.Matrix4();
    for (const [key, entries] of pool._metadata) {
      const candidates = [...entries].filter(([, entry]) => {
        const modelKey = entry.source?.modelKey;
        if (this.mountCell)
          return (
            HEARTHFOLD_INTERIOR_WINDOWS.includes(modelKey) ||
            modelKey === HEARTHFOLD_CHAPEL_KIT.roseWindow ||
            HEARTHFOLD_WALL_MOUNTED_FURNISHINGS.includes(modelKey) ||
            CASTLE_WALL_ART.test(getHearthfoldAsset(modelKey)?.source ?? '')
          );
        return (
          isHearthfoldCaveWallTile(modelKey) ||
          /^hearthfold-cave-wall-opening(?:-aligned)?(?:-cap)?$/.test(modelKey || '') ||
          HEARTHFOLD_INTERIOR_WINDOWS.includes(modelKey) ||
          HEARTHFOLD_WALL_MOUNTED_FURNISHINGS.includes(modelKey)
        );
      });
      if (!candidates.length) continue;
      const object = pool._groups.get(key)?.instancedMesh;
      if (!object?.isInstancedMesh || !object.geometry)
        throw new Error('Wall-mounted scenery is missing its instanced geometry');
      object.updateWorldMatrix(true, false);
      const instances = [];
      for (const [index, entry] of candidates) {
        if (this.mountCell) {
          object.getMatrixAt(index, transform);
          transform.premultiply(object.matrixWorld).premultiply(this.inverseWorld);
          const cell = this.mountCell(
            (transform.elements[12] * 5) / this.tile,
            (transform.elements[14] * 5) / this.tile
          );
          if (cell >= 0) instances.push({ index, entry, position: entry.position, cells: [cell] });
          continue;
        }
        const wallFurniture = HEARTHFOLD_WALL_MOUNTED_FURNISHINGS.includes(entry.source.modelKey);
        if (HEARTHFOLD_INTERIOR_WINDOWS.includes(entry.source.modelKey) || wallFurniture) {
          const { gridX, gridY } = entry.source;
          if (
            !Number.isInteger(gridX) ||
            !Number.isInteger(gridY) ||
            gridX < 0 ||
            gridY < 0 ||
            gridX >= this.cols ||
            gridY >= this.rows
          )
            throw new Error('Wall-mounted scenery has invalid cutaway metadata');
          if (wallFurniture) {
            const x = gridX + 0.5 + (entry.source.gridOffsetX ?? 0);
            const z = gridY + 0.5 + (entry.source.gridOffsetY ?? 0);
            if (Math.min(x, z, this.cols - x, this.rows - z) > 0.25 + EPSILON) continue;
          }
          const cell = gridY * this.cols + gridX;
          if (this.wallCells[cell])
            instances.push({
              index,
              entry,
              position: entry.position,
              cells: [cell],
              lintel: false,
              hideWhenAll: true,
            });
          continue;
        }
        const cells = new Set();
        const faces = [];
        if (/^hearthfold-cave-wall-opening(?:-aligned)?(?:-cap)?$/.test(entry.source.modelKey)) {
          const { gridX, gridY, angleRadians } = entry.source;
          const turns = Math.round(angleRadians / (Math.PI / 2));
          if (
            !Number.isInteger(gridX) ||
            !Number.isInteger(gridY) ||
            !Number.isFinite(angleRadians) ||
            Math.abs(angleRadians - turns * (Math.PI / 2)) > 1e-6
          )
            throw new Error('A cave opening has invalid cutaway metadata');
          const direction = ((turns % 4) + 4) % 4;
          const neighbors =
            direction === 0 || direction === 2
              ? [
                  [gridX - 1, gridY + (direction === 0 ? -1 : 1)],
                  [gridX + 2, gridY + (direction === 0 ? -1 : 1)],
                ]
              : [
                  [gridX + (direction === 1 ? -1 : 1), gridY - 1],
                  [gridX + (direction === 1 ? -1 : 1), gridY + 2],
                ];
          for (const [x, z] of neighbors) {
            if (x < 0 || z < 0 || x >= this.cols || z >= this.rows) continue;
            const cell = z * this.cols + x;
            if (this.wallCells[cell]) cells.add(cell);
          }
          if (cells.size)
            faces.push({
              cells: [...cells],
              normal: { x: -Math.sin(angleRadians), z: -Math.cos(angleRadians) },
              cutParallel: true,
            });
        }
        const edges = hearthfoldCaveWallCoverage(
          [{ ...entry.source, persistedScale: entry.scale }],
          this.tile
        );
        for (const edge of edges) {
          const [axis, xValue, zValue] = edge.split(':');
          const x = Number(xValue);
          const z = Number(zValue);
          const neighbors =
            axis === 'h'
              ? [
                  [x, z - 1],
                  [x, z],
                ]
              : [
                  [x - 1, z],
                  [x, z],
                ];
          const owners = [];
          for (const [side, [px, pz]] of neighbors.entries()) {
            if (px < 0 || pz < 0 || px >= this.cols || pz >= this.rows) continue;
            const cellIndex = pz * this.cols + px;
            if (this.wallCells[cellIndex]) {
              cells.add(cellIndex);
              owners.push({ index: cellIndex, side });
            }
          }
          if (owners.length) {
            const sign = owners[0].side === 0 ? -1 : 1;
            const floorAt = (px, pz) =>
              px >= 0 &&
              pz >= 0 &&
              px < this.cols &&
              pz < this.rows &&
              this.heights[pz * this.cols + px] <= CAVERN_FLOOR_MAX_LEVEL;
            let entranceNormal = null;
            if (entry.source.alignedCaveModules && !entry.source.modelKey.includes('-corner-')) {
              if (axis === 'v' && z < 2 && (floorAt(x - 1, 0) || floorAt(x, 0)))
                entranceNormal = { x: 0, z: -1 };
              else if (
                axis === 'v' &&
                z >= this.rows - 2 &&
                (floorAt(x - 1, this.rows - 1) || floorAt(x, this.rows - 1))
              )
                entranceNormal = { x: 0, z: 1 };
              else if (axis === 'h' && x < 2 && (floorAt(0, z - 1) || floorAt(0, z)))
                entranceNormal = { x: -1, z: 0 };
              else if (
                axis === 'h' &&
                x >= this.cols - 2 &&
                (floorAt(this.cols - 1, z - 1) || floorAt(this.cols - 1, z))
              )
                entranceNormal = { x: 1, z: 0 };
            }
            faces.push({
              cells: owners.map(({ index }) => index),
              normal: entranceNormal ?? (axis === 'h' ? { x: 0, z: sign } : { x: sign, z: 0 }),
              cutParallel: !entry.source.modelKey.includes('-corner-'),
              hideOnFacing: !!entranceNormal,
            });
          }
        }
        if (cells.size) {
          let occlusionBounds = null;
          let occlusionCells = null;
          if (entry.source.alignedCaveModules && entry.source.modelKey.includes('-corner-')) {
            if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
            if (!object.geometry.boundingBox || object.geometry.boundingBox.isEmpty())
              throw new Error('A cave corner has no measurable cutaway bounds');
            object.getMatrixAt(index, transform);
            transform.premultiply(object.matrixWorld).premultiply(this.inverseWorld);
            occlusionBounds = object.geometry.boundingBox.clone().applyMatrix4(transform);
            this.collectFloorRays = true;
            occlusionCells = [];
            const firstX = Math.max(0, Math.floor(occlusionBounds.min.x / this.tile));
            const lastX = Math.min(this.cols - 1, Math.floor(occlusionBounds.max.x / this.tile));
            const firstZ = Math.max(0, Math.floor(occlusionBounds.min.z / this.tile));
            const lastZ = Math.min(this.rows - 1, Math.floor(occlusionBounds.max.z / this.tile));
            for (let z = firstZ; z <= lastZ; z++)
              for (let x = firstX; x <= lastX; x++) {
                const cell = z * this.cols + x;
                if (this.wallCells[cell]) occlusionCells.push(cell);
              }
          }
          instances.push({
            index,
            entry,
            position: entry.position,
            cells: [...cells],
            faces,
            occlusionBounds,
            occlusionCells,
            lintel: false,
            hideWhenAll: true,
          });
        }
      }
      if (instances.length)
        this.wallModels.push({
          object,
          instances,
          pool,
          key,
          original: Float32Array.from(object.instanceMatrix.array),
        });
    }
  }

  _updateWallModels(hidden, hideLintels = false, direction = null) {
    const zero = new this.three.Matrix4().makeScale(0, 0, 0);
    const angled = direction && Math.hypot(direction.x, direction.z) > EPSILON;
    for (const model of this.wallModels) {
      if (model.instances) {
        for (const instance of model.instances) {
          if (
            model.pool &&
            (model.pool._groups.get(model.key)?.instancedMesh !== model.object ||
              model.pool._metadata.get(model.key)?.get(instance.index) !== instance.entry ||
              instance.entry.position !== instance.position)
          )
            continue;
          if (
            (hideLintels && instance.lintel) ||
            (angled &&
              instance.occlusionBounds &&
              instance.occlusionCells.some((index) => hidden[index]) &&
              this.floorRays.some((ray) =>
                segmentIntersectsBounds(ray, instance.occlusionBounds)
              )) ||
            (direction && instance.faces?.length
              ? instance.faces.some(({ cells, normal, cutParallel, hideOnFacing }) => {
                  const facing = direction.x * normal.x + direction.z * normal.z;
                  return (
                    (facing < -EPSILON || (angled && cutParallel && Math.abs(facing) <= EPSILON)) &&
                    (hideOnFacing || cells.some((index) => hidden[index]))
                  );
                })
              : instance.hideWhenAll
                ? instance.cells.every((index) => hidden[index])
                : instance.cells.some((index) => hidden[index]))
          )
            model.object.setMatrixAt(instance.index, zero);
          else
            model.object.instanceMatrix.array.set(
              model.original.subarray(instance.index * 16, instance.index * 16 + 16),
              instance.index * 16
            );
        }
        model.object.instanceMatrix.needsUpdate = true;
        model.object.boundingSphere = null;
        model.object.boundingBox = null;
      } else
        model.object.visible =
          model.visible &&
          !(hideLintels && model.lintel) &&
          !model.cells.some((index) => hidden[index]);
    }
  }

  restore() {
    this._updateWallModels(new Uint8Array(this.wallCells.length));
    if (this.mesh) {
      const geometry = this.mesh.geometry;
      const index = geometry.getIndex();
      index.array.set(this.indices);
      index.needsUpdate = true;
      geometry.setDrawRange(0, this.indices.length);
    }
    this.hidden.fill(0);
    this.floorRays.length = 0;
    this.hideLintels = false;
    this.lastFacing = null;
    this.lastMatrices = null;
  }

  update(camera) {
    if (!this.mesh || !camera) return;
    camera.updateMatrixWorld();
    this.mesh.updateWorldMatrix(true, false);
    const matrices = [
      ...camera.matrixWorld.elements,
      ...camera.projectionMatrix.elements,
      ...this.mesh.matrixWorld.elements,
    ];
    if (this.lastMatrices && matrices.every((value, index) => value === this.lastMatrices[index]))
      return;
    this.lastMatrices = matrices;
    this.nextHidden.fill(0);
    this.floorRays.length = 0;
    this.inverseWorld.copy(this.mesh.matrixWorld).invert();
    this.raycaster.setFromCamera(this.screen.set(0, 0), camera);
    this.cameraPlane.copy(this.raycaster.ray.origin);
    this.cameraDirection.copy(this.raycaster.ray.direction);
    this.localCameraDirection.copy(this.cameraDirection).transformDirection(this.inverseWorld);
    const facing = ['x', 'z']
      .map((axis) =>
        Math.abs(this.localCameraDirection[axis]) <= EPSILON
          ? 0
          : Math.sign(this.localCameraDirection[axis])
      )
      .join(':');
    const hideLintels = this.lintels.size > 0 && this.cameraDirection.y <= TOP_DOWN_DIRECTION_Y;
    for (const index of this.floors) {
      const x = index % this.cols;
      const z = Math.floor(index / this.cols);
      for (const [sample, [offsetX, offsetZ]] of FLOOR_SAMPLES.entries()) {
        if (this.floorSamples && !(this.floorSamples[index] & (1 << sample))) continue;
        this.floorPoint.set(
          (x + offsetX) * this.tile,
          this.heights[index] * this.elevationUnit,
          (z + offsetZ) * this.tile
        );
        this.worldPoint.copy(this.floorPoint).applyMatrix4(this.mesh.matrixWorld);
        this.projected.copy(this.worldPoint).project(camera);
        if (
          this.projected.x < -1 ||
          this.projected.x > 1 ||
          this.projected.y < -1 ||
          this.projected.y > 1 ||
          this.projected.z < -1 ||
          this.projected.z > 1
        )
          continue;
        if (camera.isOrthographicCamera) {
          const distance = this.origin
            .subVectors(this.cameraPlane, this.worldPoint)
            .dot(this.cameraDirection);
          this.origin.copy(this.worldPoint).addScaledVector(this.cameraDirection, distance);
        } else this.origin.copy(this.cameraPlane);
        this.origin.applyMatrix4(this.inverseWorld);
        if (this.collectFloorRays)
          this.floorRays.push([
            this.origin.x,
            this.origin.y,
            this.origin.z,
            this.floorPoint.x,
            this.floorPoint.y,
            this.floorPoint.z,
          ]);
        this._markObstructions(this.origin, this.floorPoint);
      }
    }
    if (
      hideLintels === this.hideLintels &&
      facing === this.lastFacing &&
      this.nextHidden.every((value, index) => value === this.hidden[index])
    ) {
      this._updateWallModels(this.hidden, hideLintels, this.localCameraDirection);
      return;
    }
    this.hidden.set(this.nextHidden);
    this.hideLintels = hideLintels;
    this.lastFacing = facing;
    this._updateWallModels(this.hidden, hideLintels, this.localCameraDirection);
    const geometry = this.mesh.geometry;
    const destination = geometry.getIndex();
    let written = 0;
    for (let offset = 0; offset < this.indices.length; offset += 3) {
      const cell = this.triangleCells[offset / 3];
      if (cell && this.hidden[cell - 1]) continue;
      if (hideLintels && this.triangleLintels[offset / 3]) continue;
      destination.array[written++] = this.indices[offset];
      destination.array[written++] = this.indices[offset + 1];
      destination.array[written++] = this.indices[offset + 2];
    }
    destination.needsUpdate = true;
    geometry.setDrawRange(0, written);
  }

  _markObstructions(origin, target) {
    const dx = target.x - origin.x;
    const dz = target.z - origin.z;
    let start = 0;
    let end = 1;
    for (const [coordinate, delta, limit] of [
      [origin.x, dx, this.cols * this.tile],
      [origin.z, dz, this.rows * this.tile],
    ]) {
      if (Math.abs(delta) < EPSILON) {
        if (coordinate < 0 || coordinate >= limit) return;
        continue;
      }
      const first = -coordinate / delta;
      const last = (limit - coordinate) / delta;
      start = Math.max(start, Math.min(first, last));
      end = Math.min(end, Math.max(first, last));
    }
    if (start >= end) return;
    const initial = Math.min(end, start + EPSILON);
    let x = Math.min(this.cols - 1, Math.max(0, Math.floor((origin.x + dx * initial) / this.tile)));
    let z = Math.min(this.rows - 1, Math.max(0, Math.floor((origin.z + dz * initial) / this.tile)));
    const stepX = Math.sign(dx);
    const stepZ = Math.sign(dz);
    let entry = start;
    while (entry < end && x >= 0 && z >= 0 && x < this.cols && z < this.rows) {
      const nextX = stepX ? ((stepX > 0 ? x + 1 : x) * this.tile - origin.x) / dx : Infinity;
      const nextZ = stepZ ? ((stepZ > 0 ? z + 1 : z) * this.tile - origin.z) / dz : Infinity;
      const exit = Math.min(end, nextX, nextZ);
      const index = z * this.cols + x;
      if (this.stopAtFloor(index)) break;
      const lowestY = Math.min(
        origin.y + (target.y - origin.y) * entry,
        origin.y + (target.y - origin.y) * exit
      );
      if (this.wallCells[index] && lowestY <= this.wallTops[index] + EPSILON) {
        if (this.wallSolids) {
          const scale = 5 / this.tile;
          this.wallRayStart.lerpVectors(origin, target, entry).multiplyScalar(scale);
          this.wallRayEnd.lerpVectors(origin, target, exit).multiplyScalar(scale);
          if (
            this.wallSolids[index].some((solid) =>
              segmentIntersectsSolid(this.wallRayStart, this.wallRayEnd, solid)
            )
          )
            this.nextHidden[index] = 1;
        } else this.nextHidden[index] = 1;
      }
      if (exit >= end) break;
      if (nextX <= nextZ + EPSILON) x += stepX;
      if (nextZ <= nextX + EPSILON) z += stepZ;
      entry = exit;
    }
  }
}
