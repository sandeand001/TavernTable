import {
  decodePlayerTerrainBuffer,
  MAX_SCENERY_MASK_TRIANGLES,
} from '../../campaigns/PlayerPublicProtocol.js';
import { encodeBase64 } from '../../storage/base64.js';
import { sha256 } from '../../storage/sha256.js';

const EPS = 1e-5;
const MAX_SOURCE_VERTICES = 600000;
const MAX_ALPHA_WORK = 200000;

function sourceGeometry(geometry) {
  const position = geometry?.getAttribute?.('position');
  const index = geometry?.getIndex?.();
  const count = index?.count ?? position?.count;
  if (
    !position ||
    position.itemSize !== 3 ||
    !Number.isInteger(count) ||
    count <= 0 ||
    count > MAX_SOURCE_VERTICES ||
    count % 3
  )
    throw new Error('A scenery model has invalid visibility geometry');
  const positions = new Float32Array(count * 3);
  const vertices = new Uint32Array(count);
  for (let offset = 0; offset < count; offset++) {
    const vertex = index ? index.getX(offset) : offset;
    if (!Number.isInteger(vertex) || vertex < 0 || vertex >= position.count)
      throw new Error('A scenery model has invalid visibility geometry');
    vertices[offset] = vertex;
    for (let axis = 0; axis < 3; axis++) {
      const value = position.getComponent(vertex, axis);
      if (!Number.isFinite(value))
        throw new Error('A scenery model has invalid visibility geometry');
      positions[offset * 3 + axis] = value;
    }
  }
  const drawStart = geometry.drawRange.start;
  const drawCount = geometry.drawRange.count;
  if (
    !Number.isInteger(drawStart) ||
    drawStart < 0 ||
    drawStart % 3 ||
    (drawCount !== Infinity && (!Number.isInteger(drawCount) || drawCount < 0 || drawCount % 3))
  )
    throw new Error('A scenery model has an unsupported visibility draw range');
  if (geometry.groups.length > MAX_SOURCE_VERTICES / 3)
    throw new Error('A scenery model has too many material groups');
  const groups = geometry.groups.map(({ start, count: length, materialIndex }) => {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(length) ||
      !Number.isInteger(materialIndex) ||
      start < 0 ||
      length < 0 ||
      start % 3 ||
      length % 3 ||
      start + length > count ||
      materialIndex < 0 ||
      materialIndex > 0xffffffff
    )
      throw new Error('A scenery model has invalid material groups');
    return { start, count: length, materialIndex };
  });
  return {
    positions,
    vertices,
    count,
    groups,
    drawStart: Math.min(drawStart, count),
    drawEnd: Math.min(count, drawCount === Infinity ? count : drawStart + drawCount),
  };
}

async function geometryKey(source, crypto) {
  const layout = new Uint32Array(4 + source.groups.length * 3);
  layout.set([source.count, source.drawStart, source.drawEnd, source.groups.length]);
  source.groups.forEach((group, index) => {
    layout.set([group.start, group.count, group.materialIndex], 4 + index * 3);
  });
  const header = new Uint8Array(layout.buffer);
  const positions = new Uint8Array(source.positions.buffer);
  const bytes = new Uint8Array(header.length + positions.length);
  bytes.set(header);
  bytes.set(positions, header.length);
  return sha256(bytes, crypto);
}

function facesFor(source, material) {
  const materials = Array.isArray(material) ? material : [material];
  if (!materials.length || materials.some((entry) => !entry))
    throw new Error('A scenery model has invalid visibility materials');
  const groups = Array.isArray(material)
    ? source.groups
    : [{ start: 0, count: source.count, materialIndex: 0 }];
  const faces = [];
  for (const group of groups) {
    const surface = materials[group.materialIndex];
    if (!surface) throw new Error('A scenery model has invalid visibility materials');
    const start = Math.max(group.start, source.drawStart);
    const end = Math.min(group.start + group.count, source.drawEnd);
    for (let offset = start; offset + 2 < end; offset += 3) {
      if (faces.length >= MAX_SOURCE_VERTICES / 3)
        throw new Error('The scenery visibility geometry is too complex');
      faces.push({ triangle: offset / 3, materialIndex: group.materialIndex, surface });
    }
  }
  return faces;
}

function canRenderSurface(surface) {
  const opacity = surface.opacity ?? 1;
  const cutoff = surface.alphaTest ?? 0;
  return (
    surface.visible !== false &&
    surface.colorWrite !== false &&
    Number.isFinite(opacity) &&
    Number.isFinite(cutoff) &&
    opacity > 0 &&
    cutoff >= 0
  );
}

function wrappedIndex(index, size, mode, three) {
  if (mode === three.ClampToEdgeWrapping) return Math.max(0, Math.min(size - 1, index));
  if (mode === three.RepeatWrapping) return ((index % size) + size) % size;
  if (mode === three.MirroredRepeatWrapping) {
    const doubled = size * 2;
    const value = ((index % doubled) + doubled) % doubled;
    return value < size ? value : doubled - value - 1;
  }
  throw new Error('The scenery texture uses an unsupported wrapping mode');
}

function textureSample(texture, alpha, u, v, three) {
  if (!alpha.values) return alpha.minimum;
  const { width, height, values } = alpha;
  const at = (x, y) =>
    values[
      wrappedIndex(y, height, texture.wrapT, three) * width +
        wrappedIndex(x, width, texture.wrapS, three)
    ] / 255;
  const nearest = at(Math.floor(u * width), Math.floor(v * height));
  const x = u * width - 0.5;
  const y = v * height - 0.5;
  const left = Math.floor(x);
  const top = Math.floor(y);
  const fx = x - left;
  const fy = y - top;
  const linear =
    at(left, top) * (1 - fx) * (1 - fy) +
    at(left + 1, top) * fx * (1 - fy) +
    at(left, top + 1) * (1 - fx) * fy +
    at(left + 1, top + 1) * fx * fy;
  const nearestMinification = [
    three.NearestFilter,
    three.NearestMipmapNearestFilter,
    three.NearestMipmapLinearFilter,
  ].includes(texture.minFilter);
  const nearestMagnification = texture.magFilter === three.NearestFilter;
  if (nearestMinification && nearestMagnification) return nearest;
  if (!nearestMinification && !nearestMagnification) return linear;
  return Math.min(nearest, linear);
}

function textureUpperBound(texture, alpha, vertices, three, budget) {
  if (!alpha.values) return alpha.maximum;
  const minU = Math.min(...vertices.map((vertex) => vertex.u));
  const maxU = Math.max(...vertices.map((vertex) => vertex.u));
  const minV = Math.min(...vertices.map((vertex) => vertex.v));
  const maxV = Math.max(...vertices.map((vertex) => vertex.v));
  let x0 = Math.floor(minU * alpha.width - 0.5);
  let x1 = Math.floor(maxU * alpha.width - 0.5) + 1;
  let y0 = Math.floor(minV * alpha.height - 0.5);
  let y1 = Math.floor(maxV * alpha.height - 0.5) + 1;
  if (![x0, x1, y0, y1].every(Number.isSafeInteger)) return alpha.maximum;
  if (texture.wrapS === three.ClampToEdgeWrapping) {
    x0 = Math.max(0, Math.min(alpha.width - 1, x0));
    x1 = Math.max(0, Math.min(alpha.width - 1, x1));
  }
  if (texture.wrapT === three.ClampToEdgeWrapping) {
    y0 = Math.max(0, Math.min(alpha.height - 1, y0));
    y1 = Math.max(0, Math.min(alpha.height - 1, y1));
  }
  const count = (x1 - x0 + 1) * (y1 - y0 + 1);
  if (count > 1024) return alpha.maximum;
  budget.work += count;
  if (budget.work > MAX_ALPHA_WORK)
    throw new Error('Scenery texture visibility is too complex to verify safely');
  let maximum = 0;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      maximum = Math.max(
        maximum,
        alpha.values[
          wrappedIndex(y, alpha.height, texture.wrapT, three) * alpha.width +
            wrappedIndex(x, alpha.width, texture.wrapS, three)
        ]
      );
  return maximum / 255;
}

function visibleTexturedFragment(surface, geometry, source, triangle, weights, three, budget) {
  const textures = [
    ...(surface.map ? [{ texture: surface.map, property: 'sceneryAlpha' }] : []),
    ...(surface.alphaMap ? [{ texture: surface.alphaMap, property: 'sceneryGreen' }] : []),
  ];
  const sources = [];
  for (const { texture, property } of textures) {
    const alpha = texture.image?.[property];
    if (
      !alpha ||
      !Number.isInteger(alpha.width) ||
      !Number.isInteger(alpha.height) ||
      alpha.width < 1 ||
      alpha.height < 1 ||
      !Number.isFinite(alpha.minimum) ||
      !Number.isFinite(alpha.maximum) ||
      alpha.minimum < 0 ||
      alpha.maximum > 1 ||
      alpha.minimum > alpha.maximum ||
      (alpha.values && alpha.values.length !== alpha.width * alpha.height)
    )
      return null;
    const channel = texture.channel ?? 0;
    const uv = geometry.getAttribute(channel ? `uv${channel}` : 'uv');
    if (!uv || uv.itemSize < 2) return null;
    if (texture.matrixAutoUpdate) texture.updateMatrix();
    sources.push({ texture, alpha, uv, matrix: texture.matrix.elements });
  }
  const color = geometry.getAttribute('color');
  const vertices = source.vertices.subarray(triangle * 3, triangle * 3 + 3);
  const fragment = weights.map(([first, second]) => {
    const factors = [first, second, 1 - first - second];
    let colorAlpha = 0;
    for (let index = 0; index < 3; index++) {
      colorAlpha +=
        factors[index] *
        (surface.vertexColors && color?.itemSize === 4
          ? color.getComponent(vertices[index], 3)
          : 1);
    }
    const coordinates = sources.map(({ texture, uv, matrix }) => {
      let u = 0;
      let v = 0;
      for (let index = 0; index < 3; index++) {
        u += factors[index] * uv.getComponent(vertices[index], 0);
        v += factors[index] * uv.getComponent(vertices[index], 1);
      }
      const transformedU = matrix[0] * u + matrix[3] * v + matrix[6];
      let transformedV = matrix[1] * u + matrix[4] * v + matrix[7];
      if (texture.flipY) transformedV = 1 - transformedV;
      if (![transformedU, transformedV].every(Number.isFinite))
        throw new Error('The scenery texture has invalid visibility coordinates');
      return { u: transformedU, v: transformedV };
    });
    if (!Number.isFinite(colorAlpha))
      throw new Error('The scenery texture has invalid visibility coordinates');
    return { coordinates, colorAlpha };
  });
  const opacity = surface.opacity ?? 1;
  const cutoff = surface.alphaTest ?? 0;
  const middle = (first, second) => ({
    coordinates: first.coordinates.map((point, index) => ({
      u: (point.u + second.coordinates[index].u) / 2,
      v: (point.v + second.coordinates[index].v) / 2,
    })),
    colorAlpha: (first.colorAlpha + second.colorAlpha) / 2,
  });
  const pending = [{ vertices: fragment, depth: 0 }];
  let unresolved = false;
  while (pending.length) {
    if (++budget.work > MAX_ALPHA_WORK)
      throw new Error('Scenery texture visibility is too complex to verify safely');
    const { vertices: part, depth } = pending.pop();
    const maximum = sources.reduce(
      (value, { texture, alpha }, index) =>
        value *
        textureUpperBound(
          texture,
          alpha,
          part.map((point) => point.coordinates[index]),
          three,
          budget
        ),
      1
    );
    if (opacity * maximum * Math.max(...part.map((point) => point.colorAlpha)) <= cutoff) continue;
    const center = {
      coordinates: sources.map((_, index) => ({
        u:
          (part[0].coordinates[index].u +
            part[1].coordinates[index].u +
            part[2].coordinates[index].u) /
          3,
        v:
          (part[0].coordinates[index].v +
            part[1].coordinates[index].v +
            part[2].coordinates[index].v) /
          3,
      })),
      colorAlpha: (part[0].colorAlpha + part[1].colorAlpha + part[2].colorAlpha) / 3,
    };
    if (
      [...part, center].some((point) => {
        const sampled = sources.reduce(
          (value, { texture, alpha }, index) =>
            value *
            textureSample(
              texture,
              alpha,
              point.coordinates[index].u,
              point.coordinates[index].v,
              three
            ),
          1
        );
        return opacity * point.colorAlpha * sampled > cutoff + 1e-7;
      })
    )
      return true;
    if (depth >= 18) {
      unresolved = true;
      continue;
    }
    const a = middle(part[0], part[1]);
    const b = middle(part[1], part[2]);
    const c = middle(part[2], part[0]);
    pending.push(
      { vertices: [part[0], a, c], depth: depth + 1 },
      { vertices: [a, part[1], b], depth: depth + 1 },
      { vertices: [c, b, part[2]], depth: depth + 1 },
      { vertices: [a, b, c], depth: depth + 1 }
    );
  }
  if (unresolved) throw new Error('Scenery texture visibility is too complex to verify safely');
  return false;
}

function provesFragment(surface, geometry, source, triangle, weights, three, budget) {
  const cutoff = surface.alphaTest ?? 0;
  if (!surface.transparent && cutoff === 0) return true;
  if (surface.map || surface.alphaMap)
    return visibleTexturedFragment(surface, geometry, source, triangle, weights, three, budget);
  const color = geometry.getAttribute('color');
  if (!surface.vertexColors || color?.itemSize !== 4) return (surface.opacity ?? 1) > cutoff;
  const vertices = source.vertices.subarray(triangle * 3, triangle * 3 + 3);
  return weights.some(([first, second]) => {
    const value =
      first * color.getComponent(vertices[0], 3) +
      second * color.getComponent(vertices[1], 3) +
      (1 - first - second) * color.getComponent(vertices[2], 3);
    return (surface.opacity ?? 1) * value > cutoff;
  });
}

function encode(values) {
  return encodeBase64(new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
}

export function hasVisibleScenerySurface({ three, geometry, material, sight, toCampaign = null }) {
  if (!three || !sight || (toCampaign !== null && !toCampaign?.isMatrix4))
    throw new Error('Scenery visibility needs a physical sight mask');
  const transform = toCampaign ?? new three.Matrix4();
  const source = sourceGeometry(geometry);
  const faces = facesFor(source, material);
  const normal = new three.Vector3();
  const edge = new three.Vector3();
  const towardEye = new three.Vector3();
  const budget = { work: 0 };
  let unknown = false;
  for (const { triangle, surface } of faces) {
    if (!canRenderSurface(surface)) continue;
    const points = [0, 1, 2].map((vertex) => {
      const offset = (triangle * 3 + vertex) * 3;
      return new three.Vector3(
        source.positions[offset],
        source.positions[offset + 1],
        source.positions[offset + 2]
      ).applyMatrix4(transform);
    });
    normal.subVectors(points[1], points[0]).cross(edge.subVectors(points[2], points[0]));
    if (normal.lengthSq() < EPS ** 4) continue;
    if (sight.eye && surface.side !== three.DoubleSide) {
      const facing = normal.dot(towardEye.subVectors(sight.eye, points[0]));
      if (surface.side === three.BackSide ? facing >= 0 : facing <= 0) continue;
    }
    const proof = provesFragment(
      surface,
      geometry,
      source,
      triangle,
      [
        [1, 0],
        [0, 1],
        [0, 0],
      ],
      three,
      budget
    );
    if (proof === true) return true;
    if (proof === null) unknown = true;
  }
  if (unknown) throw new Error('Scenery transparency cannot be verified on the host');
  return false;
}

function decodeMask(mask, source, material) {
  if (
    !mask ||
    Object.keys(mask).sort().join(',') !== 'barycentric,geometryKey,materials,triangles' ||
    typeof mask.geometryKey !== 'string' ||
    !/^[a-f0-9]{64}$/.test(mask.geometryKey)
  )
    throw new Error('The scenery visibility mask is invalid');
  const triangles = decodePlayerTerrainBuffer(mask.triangles);
  const materials = decodePlayerTerrainBuffer(mask.materials);
  const barycentric = decodePlayerTerrainBuffer(mask.barycentric);
  if (
    !triangles.length ||
    triangles.length > MAX_SCENERY_MASK_TRIANGLES ||
    materials.length !== triangles.length ||
    barycentric.length !== triangles.length * 6
  )
    throw new Error('The scenery visibility mask is invalid');
  const allowed = new Set(
    facesFor(source, material).map(({ triangle, materialIndex }) => `${triangle}:${materialIndex}`)
  );
  for (let index = 0; index < triangles.length; index++) {
    if (
      !Number.isInteger(triangles[index]) ||
      !Number.isInteger(materials[index]) ||
      !allowed.has(`${triangles[index]}:${materials[index]}`)
    )
      throw new Error('The scenery visibility mask is invalid');
    for (let vertex = 0; vertex < 3; vertex++) {
      const first = barycentric[index * 6 + vertex * 2];
      const second = barycentric[index * 6 + vertex * 2 + 1];
      if (first < -EPS || second < -EPS || first + second > 1 + EPS)
        throw new Error('The scenery visibility mask is invalid');
    }
  }
  return { triangles, materials, barycentric };
}

export async function buildSceneryVisibilityMask({
  three,
  geometry,
  material,
  sight,
  toCampaign = null,
  clipPlanes = [],
  ignoreSolid = null,
  crypto = globalThis.crypto,
}) {
  if (!three || typeof sight?.apply !== 'function')
    throw new Error('Scenery visibility needs a physical sight mask');
  const source = sourceGeometry(geometry);
  const faces = facesFor(source, material);
  if (faces.length > MAX_SOURCE_VERTICES / 3)
    throw new Error('The scenery visibility geometry is too complex');
  const vertexCount = faces.length * 3;
  const positions = new Float32Array(vertexCount * 3);
  const triangles = new Float32Array(vertexCount);
  const materials = new Float32Array(vertexCount);
  const barycentric = new Float32Array(vertexCount * 2);
  const doubleSided = new Float32Array(vertexCount);
  const accepted = new Uint8Array(faces.length);
  for (const [faceIndex, face] of faces.entries()) {
    accepted[faceIndex] = canRenderSurface(face.surface) ? 1 : 0;
    const order = face.surface.side === three.BackSide ? [0, 2, 1] : [0, 1, 2];
    for (const [offset, vertex] of order.entries()) {
      const target = faceIndex * 3 + offset;
      const sourceOffset = (face.triangle * 3 + vertex) * 3;
      positions.set(source.positions.subarray(sourceOffset, sourceOffset + 3), target * 3);
      triangles[target] = face.triangle;
      materials[target] = face.materialIndex;
      barycentric[target * 2] = vertex === 0 ? 1 : 0;
      barycentric[target * 2 + 1] = vertex === 1 ? 1 : 0;
      doubleSided[target] = face.surface.side === three.DoubleSide ? 1 : 0;
    }
  }
  const prepared = new three.BufferGeometry();
  prepared.setAttribute('position', new three.BufferAttribute(positions, 3));
  prepared.setAttribute('triangle', new three.BufferAttribute(triangles, 1));
  prepared.setAttribute('material', new three.BufferAttribute(materials, 1));
  prepared.setAttribute('barycentric', new three.BufferAttribute(barycentric, 2));
  prepared.setAttribute('doubleSided', new three.BufferAttribute(doubleSided, 1));
  let visible;
  try {
    visible = sight.apply(prepared, {
      toCampaign,
      clipPlanes,
      ignoreSolid,
      acceptTriangle: (start) => accepted[start / 3],
      allowBackfacesFor: 'doubleSided',
      maxTriangles: MAX_SCENERY_MASK_TRIANGLES,
    });
    const count = visible.getAttribute('position').count / 3;
    if (count > MAX_SCENERY_MASK_TRIANGLES)
      throw new Error('The scenery visibility mask is too complex');
    const surfaces = Array.isArray(material) ? material : [material];
    const retained = [];
    const unknown = [];
    const budget = { work: 0 };
    for (let index = 0; index < count; index++) {
      const start = index * 3;
      const triangle = visible.getAttribute('triangle').getX(start);
      const surface = surfaces[visible.getAttribute('material').getX(start)];
      const weights = [0, 1, 2].map((vertex) => [
        visible.getAttribute('barycentric').getX(start + vertex),
        visible.getAttribute('barycentric').getY(start + vertex),
      ]);
      const proof = provesFragment(surface, geometry, source, triangle, weights, three, budget);
      if (proof === true) retained.push(index);
      else if (proof === null) unknown.push(index);
    }
    if (!retained.length && unknown.length)
      throw new Error('Scenery transparency cannot be verified on the host');
    if (!retained.length) return null;
    for (const index of unknown) retained.push(index);
    retained.sort((first, second) => first - second);
    const outputTriangles = new Float32Array(retained.length);
    const outputMaterials = new Float32Array(retained.length);
    const outputBarycentric = new Float32Array(retained.length * 6);
    const bounds = new three.Box3();
    const point = new three.Vector3();
    for (const [index, original] of retained.entries()) {
      const first = original * 3;
      outputTriangles[index] = visible.getAttribute('triangle').getX(first);
      outputMaterials[index] = visible.getAttribute('material').getX(first);
      for (let vertex = 0; vertex < 3; vertex++) {
        bounds.expandByPoint(
          point.fromBufferAttribute(visible.getAttribute('position'), first + vertex)
        );
        outputBarycentric[index * 6 + vertex * 2] = visible
          .getAttribute('barycentric')
          .getX(first + vertex);
        outputBarycentric[index * 6 + vertex * 2 + 1] = visible
          .getAttribute('barycentric')
          .getY(first + vertex);
      }
    }
    return {
      mask: {
        geometryKey: await geometryKey(source, crypto),
        triangles: encode(outputTriangles),
        materials: encode(outputMaterials),
        barycentric: encode(outputBarycentric),
      },
      bounds,
    };
  } finally {
    prepared.dispose();
    visible?.dispose();
  }
}

export async function applySceneryVisibilityMask({
  three,
  geometry,
  material,
  mask,
  crypto = globalThis.crypto,
}) {
  if (!three) throw new Error('Scenery visibility requires the authorized model renderer');
  const source = sourceGeometry(geometry);
  const decoded = decodeMask(mask, source, material);
  if ((await geometryKey(source, crypto)) !== mask.geometryKey)
    throw new Error('The authorized scenery model has changed since its visibility was calculated');
  const attributes = Object.entries(geometry.attributes);
  const output = new three.BufferGeometry();
  try {
    for (const [name, attribute] of attributes) {
      if (
        !attribute ||
        !Number.isInteger(attribute.itemSize) ||
        attribute.itemSize < 1 ||
        attribute.itemSize > 4 ||
        attribute.count !== geometry.getAttribute('position').count
      )
        throw new Error('A scenery model has unsupported visibility attributes');
      const values = new Float32Array(decoded.triangles.length * 3 * attribute.itemSize);
      let cursor = 0;
      for (let index = 0; index < decoded.triangles.length; index++) {
        const offset = decoded.triangles[index] * 3;
        const vertices = source.vertices.subarray(offset, offset + 3);
        for (let vertex = 0; vertex < 3; vertex++) {
          const first = decoded.barycentric[index * 6 + vertex * 2];
          const second = decoded.barycentric[index * 6 + vertex * 2 + 1];
          const third = 1 - first - second;
          for (let axis = 0; axis < attribute.itemSize; axis++)
            values[cursor++] =
              first * attribute.getComponent(vertices[0], axis) +
              second * attribute.getComponent(vertices[1], axis) +
              third * attribute.getComponent(vertices[2], axis);
        }
      }
      output.setAttribute(name, new three.Float32BufferAttribute(values, attribute.itemSize));
    }
    for (let index = 0; index < decoded.materials.length; index++) {
      const materialIndex = decoded.materials[index];
      const previous = output.groups.at(-1);
      if (previous?.materialIndex === materialIndex) previous.count += 3;
      else output.addGroup(index * 3, 3, materialIndex);
    }
    output.computeBoundingBox();
    output.computeBoundingSphere();
    return output;
  } catch (error) {
    output.dispose();
    throw error;
  }
}
