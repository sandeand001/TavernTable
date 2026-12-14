import { getBiomeColorWithHydrology, normalizeBiomeKey } from '../../config/biome/BiomePalettes.js';
import { WATER_BIOMES } from '../../terrain/MovementMedia.js';
const WATER_MATERIALS = new WeakMap();

function validateWaterGrid({ cols, rows, getHeight, tileWorldSize, three, mergeCells = false }) {
  if (
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols <= 0 ||
    rows <= 0 ||
    typeof getHeight !== 'function' ||
    !Number.isFinite(tileWorldSize) ||
    tileWorldSize <= 0 ||
    !three
  )
    throw new Error('Water rendering requires a valid terrain grid and scale');
  if (typeof mergeCells !== 'boolean') throw new TypeError('Water merging must be boolean');
}

export function createWaterSurface({
  biomeKey,
  cols,
  rows,
  getHeight,
  tileWorldSize,
  three,
  mergeCells = false,
  movementMedia = null,
}) {
  biomeKey = normalizeBiomeKey(biomeKey);
  const natural = WATER_BIOMES.has(biomeKey);
  const authored = (movementMedia?.regions ?? []).filter(({ kind }) => kind === 'water');
  if (!natural && !authored.length) return null;
  validateWaterGrid({ cols, rows, getHeight, tileWorldSize, three, mergeCells });
  const heights = new Float64Array(cols * rows);
  for (let z = 0; z < rows; z++)
    for (let x = 0; x < cols; x++) {
      const height = getHeight(x, z);
      if (!Number.isFinite(height))
        throw new Error('Water rendering requires valid terrain heights');
      heights[z * cols + x] = height;
    }
  const positions = [];
  const colors = [];
  const indices = [];
  const color = new three.Color();
  const highlight = new three.Color(0xffffff);
  const visited = new Uint8Array(cols * rows);
  for (let z = 0; z < rows; z++)
    for (let x = 0; x < cols; x++) {
      const height = heights[z * cols + x];
      if (!natural || height >= 0 || visited[z * cols + x]) continue;
      let endX = x + 1;
      let endZ = z + 1;
      if (mergeCells) {
        while (endX < cols && !visited[z * cols + endX] && heights[z * cols + endX] === height)
          endX++;
        while (endZ < rows) {
          let matches = true;
          for (let column = x; column < endX; column++)
            if (visited[endZ * cols + column] || heights[endZ * cols + column] !== height) {
              matches = false;
              break;
            }
          if (!matches) break;
          endZ++;
        }
      }
      for (let row = z; row < endZ; row++)
        for (let column = x; column < endX; column++) visited[row * cols + column] = 1;
      const x0 = x * tileWorldSize,
        x1 = endX * tileWorldSize,
        z0 = z * tileWorldSize,
        z1 = endZ * tileWorldSize,
        first = positions.length / 3;
      positions.push(x0, 0, z0, x0, 0, z1, x1, 0, z1, x1, 0, z0);
      indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
      color.setHex(
        getBiomeColorWithHydrology(biomeKey === 'beach' ? 'coast' : biomeKey, Math.max(-8, height))
      );
      // The water and riverbed otherwise receive identical biome colors and lighting.
      color.lerp(highlight, 0.2);
      for (let vertex = 0; vertex < 4; vertex++) colors.push(color.r, color.g, color.b);
    }
  for (const { bounds } of authored) {
    const scale = tileWorldSize / 5,
      first = positions.length / 3;
    const x0 = bounds.min.x * scale,
      x1 = bounds.max.x * scale;
    const z0 = bounds.min.z * scale,
      z1 = bounds.max.z * scale,
      y = bounds.max.y * scale;
    positions.push(x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0);
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    color.setHex(0x347fa7);
    for (let vertex = 0; vertex < 4; vertex++) colors.push(color.r, color.g, color.b);
  }
  if (!positions.length) return null;
  const geometry = new three.BufferGeometry();
  geometry.setAttribute('position', new three.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new three.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const material = new three.MeshPhongMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    shininess: 90,
    specular: 0x445d68,
    side: three.DoubleSide,
    forceSinglePass: true,
  });
  const mesh = new three.Mesh(geometry, material);
  mesh.name = 'TerrainWater';
  mesh.userData.renderOnly = true;
  mesh.userData.waterSurface = true;
  mesh.userData.baseOpacity = material.opacity;
  WATER_MATERIALS.set(mesh, material);
  mesh.raycast = () => {};
  return mesh;
}

export function syncWaterSurface(parent, options) {
  syncMovementMediaSurfaces(parent, options);
  const previous = parent.getObjectByName?.('TerrainWater');
  const biomeKey = normalizeBiomeKey(options.biomeKey);
  let signature = null;
  let heights = null;
  if (
    WATER_BIOMES.has(biomeKey) ||
    options.movementMedia?.regions.some(({ kind }) => kind === 'water')
  ) {
    validateWaterGrid(options);
    heights = [];
    for (let z = 0; z < options.rows; z++)
      for (let x = 0; x < options.cols; x++) heights.push(options.getHeight(x, z));
    signature = JSON.stringify([
      biomeKey,
      options.cols,
      options.rows,
      options.tileWorldSize,
      options.mergeCells ?? false,
      options.movementMedia ?? null,
      heights,
    ]);
  }
  if (
    parent.userData?.waterSignature === signature &&
    !!previous === parent.userData.waterSurfacePresent
  )
    return previous ?? null;
  const previousMaterial = previous ? WATER_MATERIALS.get(previous) : null;
  if (previous && !previousMaterial) throw new Error('The rendered water material is missing');
  const water = heights
    ? createWaterSurface({
        ...options,
        getHeight: (x, z) => heights[z * options.cols + x],
      })
    : null;
  if (previous) {
    previous.geometry.dispose();
    previousMaterial.dispose();
    WATER_MATERIALS.delete(previous);
    previous.removeFromParent();
  }
  if (water) parent.add(water);
  parent.userData ??= {};
  parent.userData.waterSignature = signature;
  parent.userData.waterSurfacePresent = !!water;
  return water;
}

export function syncMovementMediaSurfaces(
  parent,
  { movementMedia, tileWorldSize, three, showDiggable = false }
) {
  const regions = (movementMedia?.regions ?? []).filter(({ kind }) => kind === 'diggable');
  const signature = JSON.stringify([regions, tileWorldSize, showDiggable]);
  if (parent.userData?.movementMediaSignature === signature) return;
  const previous = parent.getObjectByName('MovementMedia');
  if (previous) {
    previous.traverse((node) => {
      node.geometry?.dispose();
      node.material?.dispose();
    });
    previous.removeFromParent();
  }
  parent.userData ??= {};
  parent.userData.movementMediaSignature = signature;
  if (!regions.length) return;
  if (!three || !Number.isFinite(tileWorldSize) || tileWorldSize <= 0)
    throw new Error('Movement-media rendering requires a valid scene and map scale');
  const scale = tileWorldSize / 5;
  const earth = [];
  for (const { kind, bounds } of regions) {
    const min = Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, bounds.min[axis] * scale]));
    const max = Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, bounds.max[axis] * scale]));
    if (kind === 'diggable' && showDiggable) {
      const corners = [
        min,
        { ...min, x: max.x },
        { ...min, x: max.x, z: max.z },
        { ...min, z: max.z },
        { ...max, x: min.x, z: min.z },
        { ...max, z: min.z },
        max,
        { ...max, x: min.x },
      ];
      for (const [a, b] of [
        [0, 1],
        [1, 2],
        [2, 3],
        [3, 0],
        [4, 5],
        [5, 6],
        [6, 7],
        [7, 4],
        [0, 4],
        [1, 5],
        [2, 6],
        [3, 7],
      ])
        earth.push(
          corners[a].x,
          corners[a].y,
          corners[a].z,
          corners[b].x,
          corners[b].y,
          corners[b].z
        );
    }
  }
  const group = new three.Group();
  group.name = 'MovementMedia';
  const geometry = (positions) => {
    const result = new three.BufferGeometry();
    result.setAttribute('position', new three.Float32BufferAttribute(positions, 3));
    result.computeBoundingSphere();
    return result;
  };
  if (earth.length) {
    const mesh = new three.LineSegments(
      geometry(earth),
      new three.LineBasicMaterial({
        color: 0xb98a52,
        transparent: true,
        opacity: 0.55,
      })
    );
    mesh.raycast = () => {};
    group.add(mesh);
  }
  parent.add(group);
}
